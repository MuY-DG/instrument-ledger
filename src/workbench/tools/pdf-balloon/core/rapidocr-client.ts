import type { PDFPageProxy } from 'pdfjs-dist';
import type { PdfSession, Rect, ToleranceStandard } from '../types';
import type { OcrTextBox } from './ocr-provider';
import { DEFAULT_OCR_MODEL_ID, loadOcrModelAssets } from './ocr-models';
import { deduplicateOcrBoxes } from './rapidocr-core';
import type {
  RapidOcrLineInput,
  RapidOcrWorkerRequest,
  RapidOcrWorkerResponse,
} from './rapidocr.worker';
import {
  buildVectorDimensionCandidates,
  extractNativeVectorInRegion,
  ocrBoxesToTextSpans,
  type NativeRegionExtractResult,
  type PageVectorAnalysis,
} from './vector-extract';
import {
  extractVectorStrokeSummary,
  mergeHorizontalScaleRatioWithGlyphs,
  postProcessVectorStrokeRec,
  rasterizeWordRunUpright,
  type VectorStrokePageSummary,
  type VectorStrokeWordRun,
} from './vector-strokes';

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

async function callOcrRecLines(
  modelId: string,
  lines: RapidOcrLineInput[],
  signal?: AbortSignal,
): Promise<OcrTextBox[]> {
  if (!lines.length) return [];
  await ensureWorkerModelLoaded(modelId, signal);
  const copies: RapidOcrLineInput[] = [];
  const transfers: Transferable[] = [];
  for (const line of lines) {
    const copy = new Uint8ClampedArray(line.rgba);
    copies.push({ ...line, rgba: copy });
    transfers.push(copy.buffer);
  }
  const id = ++reqCounter;
  return postWorkerRequest(
    { id, action: 'rec-lines', modelId, lines: copies },
    transfers,
    signal,
  );
}

function multiplyViewportMatrix(m: readonly number[], n: readonly number[]): number[] {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

/**
 * Extracts non-empty native PDF text items as OcrTextBox[] so semi-outlined CAD PDFs
 * (which retain scattered TrueType CJK glyphs alongside SHX vector strokes) preserve
 * technical-requirement and title-block exclusion anchors.
 */
async function extractNativeContextTextBoxes(page: PDFPageProxy): Promise<OcrTextBox[]> {
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  const boxes: OcrTextBox[] = [];
  for (const item of tc.items) {
    if (!('str' in item) || !item.str) continue;
    const text = item.str.trim();
    if (!text) continue;
    const tx = multiplyViewportMatrix(vp.transform, item.transform);
    const lenY = Math.hypot(tx[2], tx[3]);
    const fh = lenY || Math.abs(item.height) || 8;
    const w = item.width > 0 ? item.width : text.length * fh * 0.6;
    boxes.push({
      text,
      bbox: {
        x: tx[4],
        y: tx[5] - fh * 0.85,
        width: Math.max(2, w),
        height: Math.max(2, fh),
      },
      confidence: 1,
      angleDeg: 0,
    });
  }
  return boxes;
}

function makeSubRun(base: VectorStrokeWordRun, members: VectorStrokeWordRun['members']): VectorStrokeWordRun {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const m of members) {
    if (m.x < minX) minX = m.x;
    if (m.y < minY) minY = m.y;
    if (m.x2 > maxX) maxX = m.x2;
    if (m.y2 > maxY) maxY = m.y2;
  }
  return {
    angleDeg: base.angleDeg,
    fontHeight: base.fontHeight,
    members,
    bbox: { x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) },
    ...(members.length === 1 ? { single: true } : {}),
  };
}

/**
 * Recognizes clustered vector-stroke word runs (e.g. AutoCAD SHX / outlined CAD fonts)
 * by rasterizing each isolated run upright with thickened anti-aliased strokes and
 * feeding directly into PP-OCRv4 CRNN (bypassing DBNet line-clutter and dense merge issues).
 * Geometrically verified 'Ø' glyphs are spliced around CRNN so PP-OCRv4's missing 'Ø' dict
 * entry never corrupts diameter dimensions like "Ø26", "4-Ø10", or "Ø0.2".
 */
async function recognizeVectorStrokeSummary(
  summary: VectorStrokePageSummary,
  modelId: string,
  options: {
    signal?: AbortSignal;
    onProgress?: (percent: number, label: string) => void;
    progressLabelPrefix?: string;
  } = {},
): Promise<OcrTextBox[]> {
  const runs = summary.runs;
  if (!runs.length) return [];

  const chunkSize = 48;
  const recognized: OcrTextBox[] = [];

  for (let offset = 0; offset < runs.length; offset += chunkSize) {
    options.signal?.throwIfAborted();
    const chunkRuns = runs.slice(offset, offset + chunkSize);
    const pct = 12 + Math.round(((offset + chunkRuns.length * 0.5) / runs.length) * 82);
    if (options.onProgress) {
      const done = Math.min(runs.length, offset + chunkRuns.length);
      options.onProgress(
        pct,
        `${options.progressLabelPrefix ?? '正在矢量去线直识'}（${done}/${runs.length} 词组）…`,
      );
    }

    // Build CRNN line inputs, splitting out geometrically verified 'Ø' / '▽' / '▼' glyphs
    // so CRNN reads pure digits cleanly without missing-dict corruption (PP-OCRv4 lacks Ø and ▽).
    interface RunPlan {
      run: VectorStrokeWordRun;
      pieces: Array<{ kind: 'sym'; sym: string } | { kind: 'ocr'; inputIdx: number }>;
      wholeInputIdx: number;
    }
    const lineInputs: RapidOcrLineInput[] = [];
    const plans: RunPlan[] = [];

    for (const run of chunkRuns) {
      const hasKnownSym = run.members.some((m) => Boolean(m.knownSymbol));
      if (hasKnownSym && run.members.length >= 2) {
        const pieces: RunPlan['pieces'] = [];
        let segBuf: VectorStrokeWordRun['members'] = [];
        const flushSeg = () => {
          if (!segBuf.length) return;
          const sub = makeSubRun(run, segBuf);
          const strip = rasterizeWordRunUpright(sub);
          const idx = lineInputs.length;
          lineInputs.push({
            width: strip.width,
            height: strip.height,
            rgba: strip.data,
            bbox: sub.bbox,
            angleDeg: run.angleDeg,
          });
          pieces.push({ kind: 'ocr', inputIdx: idx });
          segBuf = [];
        };
        for (const m of run.members) {
          if (m.knownSymbol) {
            flushSeg();
            pieces.push({ kind: 'sym', sym: m.knownSymbol });
          } else {
            segBuf.push(m);
          }
        }
        flushSeg();
        plans.push({
          run,
          pieces,
          wholeInputIdx: -1,
        });
      } else {
        const strip = rasterizeWordRunUpright(run);
        const wholeInputIdx = lineInputs.length;
        lineInputs.push({
          width: strip.width,
          height: strip.height,
          rgba: strip.data,
          bbox: run.bbox,
          angleDeg: run.angleDeg,
        });
        plans.push({
          run,
          pieces: [],
          wholeInputIdx,
        });
      }
    }

    const rawBoxes = await callOcrRecLines(modelId, lineInputs, options.signal);
    for (const plan of plans) {
      if (plan.wholeInputIdx >= 0) {
        const raw = rawBoxes[plan.wholeInputIdx];
        if (!raw) continue;
        const processed = postProcessVectorStrokeRec(plan.run, raw);
        if (processed) recognized.push(processed);
      } else {
        let assembled = '';
        let minConf = 1;
        let hasOcrText = false;
        for (const piece of plan.pieces) {
          if (piece.kind === 'sym') {
            assembled += piece.sym;
          } else {
            const raw = rawBoxes[piece.inputIdx];
            const txt = raw?.text.trim() ?? '';
            if (txt) {
              hasOcrText = true;
              assembled += txt;
              if (raw && raw.confidence < minConf) minConf = raw.confidence;
            }
          }
        }
        if (!hasOcrText || minConf < 0.45) continue;
        recognized.push({
          text: assembled,
          bbox: { ...plan.run.bbox },
          confidence: minConf,
          angleDeg: plan.run.angleDeg,
        });
      }
    }
  }

  return mergeHorizontalScaleRatioWithGlyphs(
    recognized,
    summary.horizontalColons,
    summary.glyphs,
  );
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
  textBbox?: Rect | null;
}> {
  const modelId = options.modelId ?? DEFAULT_OCR_MODEL_ID;
  const page = await session.doc.getPage(pageNumber);
  const pageInfo = session.pages[pageNumber - 1];
  const maxDim = Math.max(region.width, region.height, 1);

  // Fast-path 1: Exact native PDF vector text + vector primitives (± / Ø / ▽ / ▼ / GD&T frames)
  // inside the marquee region. Preserves 100% precision on vector CAD PDFs without rasterization loss
  // (including stacked same-height tolerances like "2*Ø4.5 +0.1 -0.25" and non-numeric callouts like "刻章区域").
  let nativeRegion: NativeRegionExtractResult | null = null;
  try {
    nativeRegion = await extractNativeVectorInRegion(page, pageNumber, region, standard, {
      gdtBlank: options.gdtBlank,
    });
    if (nativeRegion.candidates.length > 0) {
      return {
        boxes: nativeRegion.candidates.map((c) => ({
          text: c.rawText,
          bbox: c.fullBbox,
          confidence: 1,
          angleDeg: c.orientation,
        })),
        rawCombinedText: nativeRegion.rawText || nativeRegion.candidates.map((c) => c.rawText).join(' ').trim(),
        candidates: nativeRegion.candidates,
        textBbox: nativeRegion.textBbox,
      };
    }
  } catch (err) {
    if (options.signal?.aborted) throw err;
  }

  // Fast-path 2: Outlined / SHX vector CAD drawings when no selectable numeric text sits in the region
  try {
    const hasNativeDigitsInRegion = Boolean(nativeRegion && /\d/.test(nativeRegion.rawText));
    if (!hasNativeDigitsInRegion) {
      const strokeSummary = await extractVectorStrokeSummary(page, { region });
      if (strokeSummary.imageOpCount === 0 && strokeSummary.runs.length > 0) {
        const vectorBoxes = await recognizeVectorStrokeSummary(strokeSummary, modelId, {
          signal: options.signal,
        });
        if (vectorBoxes.length > 0) {
          const vectorSpans = ocrBoxesToTextSpans(vectorBoxes);
          const vectorCandidates = buildVectorDimensionCandidates(
            pageNumber,
            pageInfo.width,
            pageInfo.height,
            vectorSpans,
            strokeSummary.gdtFrames,
            standard,
            { gdtBlank: options.gdtBlank },
          );
          if (vectorCandidates.length > 0) {
            return {
              boxes: vectorBoxes,
              rawCombinedText: vectorBoxes.map((b) => b.text).join(' ').trim(),
              candidates: vectorCandidates,
            };
          }
        }
      } else if (
        strokeSummary.imageOpCount === 0 &&
        nativeRegion &&
        nativeRegion.rawText.trim().length > 0 &&
        nativeRegion.textBbox
      ) {
        // Pure vector page with clean non-numeric native callout text inside the marquee (e.g. "刻章区域")
        return {
          boxes: [
            {
              text: nativeRegion.rawText,
              bbox: nativeRegion.textBbox,
              confidence: 1,
              angleDeg: 0,
            },
          ],
          rawCombinedText: nativeRegion.rawText,
          candidates: [],
          textBbox: nativeRegion.textBbox,
        };
      }
    }
  } catch (err) {
    if (options.signal?.aborted) throw err;
    // Fall through to standard rendered-crop RapidOCR on any operator-list edge case.
  }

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
  ).map((c) => ({ ...c, excludedFromAuto: false }));

  const ocrCombined = pageBoxes.map((b) => b.text).join(' ').trim();
  const useNativeFallback = !candidates.length && !ocrCombined && nativeRegion?.rawText;
  const rawCombinedText = useNativeFallback ? nativeRegion!.rawText : ocrCombined;
  let textBbox: Rect | null = null;
  if (useNativeFallback && nativeRegion?.textBbox) {
    textBbox = nativeRegion.textBbox;
  } else if (pageBoxes.length > 0) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const b of pageBoxes) {
      if (b.bbox.x < minX) minX = b.bbox.x;
      if (b.bbox.y < minY) minY = b.bbox.y;
      if (b.bbox.x + b.bbox.width > maxX) maxX = b.bbox.x + b.bbox.width;
      if (b.bbox.y + b.bbox.height > maxY) maxY = b.bbox.y + b.bbox.height;
    }
    textBbox = {
      x: minX,
      y: minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    };
  }
  return { boxes: pageBoxes, rawCombinedText, candidates, textBbox };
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

  // SHX / outlined-text vector PDF fast-path: strip black leader/extension lines, cluster
  // character-scale strokes into crisp horizontal/vertical word strips, thicken strokes,
  // and run direct CRNN recognition (zero impact on raster scans, higher accuracy & faster).
  try {
    options.onProgress?.(8, `正在分析第 ${pageNumber} 页矢量笔画结构…`);
    const strokeSummary = await extractVectorStrokeSummary(page);
    if (strokeSummary.isOutlinedVectorPage) {
      const [strokeBoxes, nativeContextBoxes] = await Promise.all([
        recognizeVectorStrokeSummary(strokeSummary, modelId, {
          signal: options.signal,
          onProgress: options.onProgress,
          progressLabelPrefix: `正在矢量去线识别第 ${pageNumber} 页`,
        }),
        extractNativeContextTextBoxes(page).catch(() => [] as OcrTextBox[]),
      ]);
      const combinedBoxes = [...strokeBoxes, ...nativeContextBoxes];
      const spans = ocrBoxesToTextSpans(combinedBoxes);
      const allCandidates = buildVectorDimensionCandidates(
        pageNumber,
        pageInfo.width,
        pageInfo.height,
        spans,
        strokeSummary.gdtFrames,
        standard,
        { gdtBlank: options.gdtBlank },
      );
      if (allCandidates.length > 0) {
        const autoCandidates = allCandidates.filter((c) => !c.excludedFromAuto);
        options.onProgress?.(100, `第 ${pageNumber} 页矢量转曲直识完成`);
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
    }
  } catch (err) {
    if (options.signal?.aborted) throw err;
    // Non-fatal: fall through to standard tiled RapidOCR if vector-stroke path fails or yields empty.
  }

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
