import * as ort from 'onnxruntime-web/wasm';
import {
  parsePpOcrDictionary,
  recognizeImageBoxes,
  recognizeLineRgba,
  recognizeRegionCrop,
  type RapidOcrSessions,
} from './rapidocr-core';
import type { Rect } from '../types';
import type { OcrTextBox } from './ocr-provider';

export interface RapidOcrLineInput {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  bbox: Rect;
  angleDeg: 0 | 270;
}

export type RapidOcrWorkerRequest =
  | {
      id: number;
      action: 'init';
      modelId: string;
      wasmUrl: string;
      detBytes: Uint8Array;
      recBytes: Uint8Array;
      dictText: string;
    }
  | { id: number; action: 'reset' }
  | {
      id: number;
      action: 'region';
      modelId: string;
      width: number;
      height: number;
      rgba: Uint8ClampedArray;
    }
  | {
      id: number;
      action: 'tile';
      modelId: string;
      width: number;
      height: number;
      rgba: Uint8ClampedArray;
      maxSideLen?: number;
    }
  | {
      id: number;
      action: 'rec-lines';
      modelId: string;
      lines: RapidOcrLineInput[];
    };

export type RapidOcrWorkerResponse =
  | { id: number; ok: true; boxes?: OcrTextBox[] }
  | { id: number; ok: false; error: string };

let cachedSessions: Promise<RapidOcrSessions> | null = null;
let cachedModelId = '';
let cachedWasmBytes: Promise<Uint8Array> | null = null;
let cachedWasmUrl = '';

async function loadWasmBytes(wasmUrl: string): Promise<Uint8Array> {
  if (cachedWasmBytes && cachedWasmUrl === wasmUrl) return cachedWasmBytes;
  cachedWasmUrl = wasmUrl;
  cachedWasmBytes = (async () => {
    const res = await fetch(wasmUrl);
    if (!res.ok) throw new Error(`无法加载本地 ONNX 运行时 (${res.status}): ${wasmUrl}`);
    const buf = await res.arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (
      bytes.byteLength < 8 ||
      bytes[0] !== 0x00 ||
      bytes[1] !== 0x61 ||
      bytes[2] !== 0x73 ||
      bytes[3] !== 0x6d
    ) {
      throw new Error('本地 ONNX WASM 运行时损坏或未正确加载，请重启应用或重新构建');
    }
    return bytes;
  })().catch((err) => {
    cachedWasmBytes = null;
    throw err;
  });
  return cachedWasmBytes;
}

async function initSessions(req: Extract<RapidOcrWorkerRequest, { action: 'init' }>): Promise<RapidOcrSessions> {
  if (cachedSessions && cachedModelId === req.modelId) {
    return cachedSessions;
  }
  cachedModelId = req.modelId;
  cachedSessions = (async () => {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;

    const wasmBytes = await loadWasmBytes(req.wasmUrl);
    (ort.env.wasm as typeof ort.env.wasm & { wasmBinary?: ArrayBufferLike }).wasmBinary =
      wasmBytes.slice().buffer;

    const [detSession, recSession] = await Promise.all([
      ort.InferenceSession.create(req.detBytes, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      }),
      ort.InferenceSession.create(req.recBytes, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      }),
    ]);

    return {
      ort: ort as unknown as RapidOcrSessions['ort'],
      detSession,
      recSession,
      dict: parsePpOcrDictionary(req.dictText),
    };
  })().catch((err) => {
    cachedSessions = null;
    cachedModelId = '';
    throw err;
  });
  return cachedSessions;
}

self.onmessage = async (event: MessageEvent<RapidOcrWorkerRequest>) => {
  const req = event.data;
  try {
    if (req.action === 'reset') {
      cachedSessions = null;
      cachedModelId = '';
      self.postMessage({ id: req.id, ok: true } satisfies RapidOcrWorkerResponse);
      return;
    }

    if (req.action === 'init') {
      await initSessions(req);
      self.postMessage({ id: req.id, ok: true } satisfies RapidOcrWorkerResponse);
      return;
    }

    if (!cachedSessions || cachedModelId !== req.modelId) {
      throw new Error('本地 OCR 模型尚未加载，请重试或重新下载模型');
    }

    const sessions = await cachedSessions;
    if (req.action === 'region') {
      const boxes = await recognizeRegionCrop(sessions, {
        data: req.rgba,
        width: req.width,
        height: req.height,
      });
      self.postMessage({ id: req.id, ok: true, boxes } satisfies RapidOcrWorkerResponse);
      return;
    }
    if (req.action === 'tile') {
      const boxes = await recognizeImageBoxes(
        sessions,
        { data: req.rgba, width: req.width, height: req.height },
        { maxSideLen: req.maxSideLen ?? 960, minConfidence: 0.45 },
      );
      self.postMessage({ id: req.id, ok: true, boxes } satisfies RapidOcrWorkerResponse);
      return;
    }
    if (req.action === 'rec-lines') {
      const boxes: OcrTextBox[] = [];
      for (const line of req.lines) {
        const res = await recognizeLineRgba(sessions, {
          data: line.rgba,
          width: line.width,
          height: line.height,
        });
        boxes.push({
          text: res.text,
          bbox: line.bbox,
          confidence: res.confidence,
          angleDeg: line.angleDeg,
        });
      }
      self.postMessage({ id: req.id, ok: true, boxes } satisfies RapidOcrWorkerResponse);
    }
  } catch (error) {
    self.postMessage({
      id: req.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    } satisfies RapidOcrWorkerResponse);
  }
};
