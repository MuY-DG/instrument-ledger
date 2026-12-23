import type { PDFPageProxy } from 'pdfjs-dist';
import type { PdfSession, Rect, ToleranceStandard } from '../types';
import type { OcrTextBox } from './ocr-provider';
import { DEFAULT_OCR_MODEL_ID, loadOcrModelAssets } from './ocr-models';
import { deduplicateOcrBoxes } from './rapidocr-core';
import type { RapidOcrWorkerRequest, RapidOcrWorkerResponse } from './rapidocr.worker';
import {
  buildVectorDimensionCandidates,
  ocrBoxesToTextSpans,
  type PageVectorAnalysis,
} from './vector-extract';

function getOcrWasmUrl(): string {
  const pathStr = typeof __OCR_RESOURCE_PATH__ !== 'undefined' ? __OCR_RESOURCE_PATH__ : 'ocr/ppocr-v4';
  return new URL(`${import.meta.env.BASE_URL}${pathStr}/ort/ort-wasm-simd-threaded.wasm`, window.location.href).href;
}

let ocrWorker: Worker | null = null;
let loadedModelId: string | null = null;
let initInFlight: { modelId: string; promise: Promise<void> } | null = null;
let reqCounter = 0;
const pending = new Map<
  number,
  { resolve: (boxes: OcrTextBox[]) => void; reject: (err: Error) => void }
>();

function getWorker(): Worker {
  if (ocrWorker) return ocrWorker;
  ocrWorker = new Worker(new URL('./rapidocr.worker.ts', import.meta.url), { type: 'module' });
  ocrWorker.onmessage = (event: MessageEvent<RapidOcrWorkerResponse>) => {
    const res = event.data;
    const entry = pending.get(res.id);
    if (!entry) return;
    pending.delete(res.id);
    if (res.ok) entry.resolve(res.boxes ?? []);
    else entry.reject(new Error(res.error));
  };
  ocrWorker.onerror = (event) => {
    const err = new Error(event.message || '本地 RapidOCR 工作线程异常');
    for (const entry of pending.values()) entry.reject(err);
    pending.clear();
    ocrWorker?.terminate();
    ocrWorker = null;
    loadedModelId = null;
    initInFlight = null;
  };
  return ocrWorker;
}

function postWorkerRequest(
  req: RapidOcrWorkerRequest,
  transfer: Transferable[] = [],
  signal?: AbortSignal,
): Promise<OcrTextBox[]> {
  signal?.throwIfAborted();
  const worker = getWorker();
  return new Promise<OcrTextBox[]>((resolve, reject) => {
    const onAbort = () => {
      pending.delete(req.id);
      reject(new DOMException('OCR 已取消', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    pending.set(req.id, {
      resolve: (boxes) => {
        signal?.removeEventListener('abort', onAbort);
        resolve(boxes);
      },
      reject: (err) => {
        signal?.removeEventListener('abort', onAbort);
        reject(err);
      },
    });
    worker.postMessage(req, transfer);
  });
}

export function resetRapidOcrWorker(): void {
  loadedModelId = null;
  initInFlight = null;
  if (!ocrWorker) return;
  const id = ++reqCounter;
  ocrWorker.postMessage({ id, action: 'reset' } satisfies RapidOcrWorkerRequest);
}

async function ensureWorkerModelLoaded(modelId: string, signal?: AbortSignal): Promise<void> {
  if (loadedModelId === modelId) return;
  if (initInFlight && initInFlight.modelId === modelId) {
    await initInFlight.promise;
    return;
  }

  const task = (async () => {
    const assets = await loadOcrModelAssets(modelId);
    signal?.throwIfAborted();
    const detCopy = new Uint8Array(assets.detBytes);
    const recCopy = new Uint8Array(assets.recBytes);
    const id = ++reqCounter;
    await postWorkerRequest(
      {
        id,
        action: 'init',
        modelId,
        wasmUrl: getOcrWasmUrl(),
        detBytes: detCopy,
        recBytes: recCopy,
        dictText: assets.dictText,
      },
      [detCopy.buffer, recCopy.buffer],
      signal,
    );
    loadedModelId = modelId;
  })();

  initInFlight = { modelId, promise: task };
  try {
    await task;
  } finally {
    if (initInFlight?.promise === task) initInFlight = null;
  }
}

async function callOcrInference(
  payload:
    | { action: 'region'; modelId: string; width: number; height: number; rgba: Uint8ClampedArray }
    | {
        action: 'tile';
        modelId: string;
        width: number;
        height: number;
        rgba: Uint8ClampedArray;
        maxSideLen?: number;
      },
  signal?: AbortSignal,
): Promise<OcrTextBox[]> {
  await ensureWorkerModelLoaded(payload.modelId, signal);
  const copy = new Uint8ClampedArray(payload.rgba);
  const id = ++reqCounter;
  return postWorkerRequest({ id, ...payload, rgba: copy }, [copy.buffer], signal);
}

async function renderPageCropRgba(
  page: PDFPageProxy,
  region: Rect,
  scale: number,
  signal?: AbortSignal,
): Promise<{ rgba: Uint8ClampedArray; width: number; height: number }> {
  signal?.throwIfAborted();
  const width = Math.max(8, Math.ceil(region.width * scale));
  const height = Math.max(8, Math.ceil(region.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('无法创建 OCR 渲染画布');
  const viewport = page.getViewport({
    scale,
    offsetX: -region.x * scale,
    offsetY: -region.y * scale,
  });
  const task = page.render({ canvas, viewport, background: '#ffffff' });
  const abort = () => task.cancel();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    await task.promise;
    signal?.throwIfAborted();
    const imgData = ctx.getImageData(0, 0, width, height);
    return { rgba: imgData.data, width, height };
  } finally {
    signal?.removeEventListener('abort', abort);
    canvas.width = canvas.height = 0;
  }
}

/**
 * Region OCR: renders a user-dragged region at high DPI (~320 DPI) and runs local
 * RapidOCR (downloaded ONNX model) inside the Web Worker, returning parsed dimension candidates
 * mapped cleanly back into PDF scale=1 viewport coordinates.
 */
export async function runRapidOcrOnRegion(
  session: PdfSession,
  pageNumber: number,
  region: Rect,
  standard: ToleranceStandard,
  options: { modelId?: string; gdtBlank?: boolean; signal?: AbortSignal } = {},
): Promise<{
  boxes: OcrTextBox[];
  rawCombinedText: string;
  candidates: PageVectorAnalysis['allCandidates'];
}> {
  const modelId = options.modelId ?? DEFAULT_OCR_MODEL_ID;
  const page = await session.doc.getPage(pageNumber);
  const pageInfo = session.pages[pageNumber - 1];
  const maxDim = Math.max(region.width, region.height, 1);

  let pageBoxes: OcrTextBox[] = [];

  // For large multi-dimension marquee selections (e.g. sweeping over 10+ stacked dimensions),
  // tile the region at high DPI so every small dimension stays razor-sharp for DBNet + CRNN.
  if (maxDim * 3.0 > 1200) {
    const scale = Math.max(2.2, Math.min(3.2, 2400 / maxDim));
    const tilePdfW = 880 / scale;
    const tilePdfH = 880 / scale;
    const overlapPdf = 88 / scale;

    const tiles: Rect[] = [];
    for (let dy = 0; dy < region.height; dy += Math.max(36, tilePdfH - overlapPdf)) {
      const th = Math.min(tilePdfH, region.height - dy);
      for (let dx = 0; dx < region.width; dx += Math.max(36, tilePdfW - overlapPdf)) {
        const tw = Math.min(tilePdfW, region.width - dx);
        tiles.push({ x: region.x + dx, y: region.y + dy, width: tw, height: th });
        if (dx + tw >= region.width - 1) break;
      }
      if (dy + th >= region.height - 1) break;
    }

    const rawAll: OcrTextBox[] = [];
    for (const tile of tiles) {
      options.signal?.throwIfAborted();
      const crop = await renderPageCropRgba(page, tile, scale, options.signal);
      const tileBoxes = await callOcrInference(
        {
          action: 'tile',
          modelId,
          width: crop.width,
          height: crop.height,
          rgba: crop.rgba,
          maxSideLen: 960,
        },
        options.signal,
      );
      for (const b of tileBoxes) {
        rawAll.push({
          ...b,
          bbox: {
            x: tile.x + b.bbox.x / scale,
            y: tile.y + b.bbox.y / scale,
            width: b.bbox.width / scale,
            height: b.bbox.height / scale,
          },
        });
      }
    }
    pageBoxes = deduplicateOcrBoxes(rawAll);
  } else {
    // Render compact single/few-dimension crops at ~320 DPI (capped at 1280px per side)
    const desiredScale = 320 / 72;
    const scale = Math.max(2.2, Math.min(desiredScale, 1280 / maxDim));
    const crop = await renderPageCropRgba(page, region, scale, options.signal);
    const pixelBoxes = await callOcrInference(
      { action: 'region', modelId, width: crop.width, height: crop.height, rgba: crop.rgba },
      options.signal,
    );
    pageBoxes = pixelBoxes.map((b) => ({
      ...b,
      bbox: {
        x: region.x + b.bbox.x / scale,
        y: region.y + b.bbox.y / scale,
        width: b.bbox.width / scale,
        height: b.bbox.height / scale,
      },
    }));
  }

  const spans = ocrBoxesToTextSpans(pageBoxes);
  const candidates = buildVectorDimensionCandidates(
    pageNumber,
    pageInfo.width,
    pageInfo.height,
    spans,
    [],
    standard,
    { gdtBlank: options.gdtBlank },
  );

  const rawCombinedText = pageBoxes.map((b) => b.text).join(' ').trim();
  return { boxes: pageBoxes, rawCombinedText, candidates };
}

/**
 * Full-Page Non-Vector OCR: splits the page into overlapping high-DPI tiles, runs
 * local RapidOCR on each tile, merges & deduplicates text boxes, and returns
 * a standard PageVectorAnalysis ready for auto-ballooning and exclusive binding.
 */
export async function runRapidOcrOnFullPage(
  session: PdfSession,
  pageNumber: number,
  standard: ToleranceStandard,
  options: {
    modelId?: string;
    gdtBlank?: boolean;
    signal?: AbortSignal;
    onProgress?: (percent: number, label: string) => void;
  } = {},
): Promise<PageVectorAnalysis> {
  const modelId = options.modelId ?? DEFAULT_OCR_MODEL_ID;
  const page = await session.doc.getPage(pageNumber);
  const pageInfo = session.pages[pageNumber - 1];

  options.onProgress?.(5, '正在加载本地 RapidOCR 模型引擎…');
  await ensureWorkerModelLoaded(modelId, options.signal);

  const scale = Math.max(1.8, Math.min(3.0, 2600 / Math.max(pageInfo.width, pageInfo.height, 1)));
  const tilePdfW = 920 / scale;
  const tilePdfH = 920 / scale;
  const overlapPdf = 96 / scale;

  const tiles: Rect[] = [];
  for (let y = 0; y < pageInfo.height; y += Math.max(40, tilePdfH - overlapPdf)) {
    const th = Math.min(tilePdfH, pageInfo.height - y);
    for (let x = 0; x < pageInfo.width; x += Math.max(40, tilePdfW - overlapPdf)) {
      const tw = Math.min(tilePdfW, pageInfo.width - x);
      tiles.push({ x, y, width: tw, height: th });
      if (x + tw >= pageInfo.width - 1) break;
    }
    if (y + th >= pageInfo.height - 1) break;
  }

  const allBoxes: OcrTextBox[] = [];
  for (let i = 0; i < tiles.length; i++) {
    options.signal?.throwIfAborted();
    const tile = tiles[i];
    const pct = 10 + Math.round(((i + 0.5) / tiles.length) * 85);
    options.onProgress?.(pct, `正在 RapidOCR 识别第 ${pageNumber} 页（分块 ${i + 1}/${tiles.length}）…`);
    const rendered = await renderPageCropRgba(page, tile, scale, options.signal);
    const tileBoxes = await callOcrInference(
      {
        action: 'tile',
        modelId,
        width: rendered.width,
        height: rendered.height,
        rgba: rendered.rgba,
        maxSideLen: 960,
      },
      options.signal,
    );
    for (const b of tileBoxes) {
      allBoxes.push({
        ...b,
        bbox: {
          x: tile.x + b.bbox.x / scale,
          y: tile.y + b.bbox.y / scale,
          width: b.bbox.width / scale,
          height: b.bbox.height / scale,
        },
      });
    }
  }

  const deduped = deduplicateOcrBoxes(allBoxes);
  const spans = ocrBoxesToTextSpans(deduped);
  const allCandidates = buildVectorDimensionCandidates(
    pageNumber,
    pageInfo.width,
    pageInfo.height,
    spans,
    [],
    standard,
    { gdtBlank: options.gdtBlank },
  );
  const autoCandidates = allCandidates.filter((c) => !c.excludedFromAuto);
  options.onProgress?.(100, `第 ${pageNumber} 页 RapidOCR 识别完成`);

  return {
    pageNumber,
    width: pageInfo.width,
    height: pageInfo.height,
    textItemCount: spans.length,
    isVectorPage: false,
    allCandidates,
    autoCandidates,
  };
}
