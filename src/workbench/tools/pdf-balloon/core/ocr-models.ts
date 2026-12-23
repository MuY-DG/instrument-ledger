import { listen } from '@tauri-apps/api/event';
import { api } from '@/lib/api';
import { isTauriEnvironment } from '@/lib/themeTransition';
import type { OcrModelDownloadProgress, OcrModelInfo } from '@/types';

export type { OcrModelDownloadProgress, OcrModelInfo };

export const DEFAULT_OCR_MODEL_ID = 'ppocr-v4-zh';
const WEB_OCR_CACHE_NAME = 'folio-ocr-models-v1';

interface WebModelSpec {
  id: string;
  name: string;
  version: string;
  engine: string;
  description: string;
  downloadBytes: number;
  recommended: boolean;
  languages: string[];
  detFile: string;
  recFile: string;
  dictFile: string;
  fileMirrors: Array<{ label: string; baseUrl: string }>;
}

/**
 * Web-preview fallback catalog mirroring the Rust OCR_MODEL_CATALOG in src-tauri/src/ocr_models.rs.
 * In Tauri desktop builds, the Rust backend catalog is authoritative.
 */
const WEB_MODEL_CATALOG: WebModelSpec[] = [
  {
    id: DEFAULT_OCR_MODEL_ID,
    name: 'PP-OCRv4 中英数字通用模型',
    version: '1.4.2',
    engine: 'rapidocr-onnx',
    description:
      'PaddleOCR PP-OCRv4 轻量化 ONNX 模型，支持中文、英文、工程尺寸数字与 ±/Ø 符号，自动适配横排与竖排标注。',
    downloadBytes: 14_868_101,
    recommended: true,
    languages: ['中文', '英文', '数字/公差符号'],
    detFile: 'ch_PP-OCRv4_det_infer.onnx',
    recFile: 'ch_PP-OCRv4_rec_infer.onnx',
    dictFile: 'ppocr_keys_v1.txt',
    fileMirrors: [
      {
        label: 'jsDelivr CDN',
        baseUrl: 'https://cdn.jsdelivr.net/npm/@gutenye/ocr-models@1.4.2/assets/',
      },
      {
        label: 'Fastly jsDelivr',
        baseUrl: 'https://fastly.jsdelivr.net/npm/@gutenye/ocr-models@1.4.2/assets/',
      },
      {
        label: 'unpkg CDN',
        baseUrl: 'https://unpkg.com/@gutenye/ocr-models@1.4.2/assets/',
      },
    ],
  },
];

let webDownloadAbort: AbortController | null = null;

function webCacheKey(modelId: string, fileName: string): string {
  return `https://folio-local.invalid/ocr-models/${encodeURIComponent(modelId)}/${encodeURIComponent(fileName)}`;
}

async function inspectWebModel(spec: WebModelSpec): Promise<OcrModelInfo> {
  let installed = false;
  let installedBytes = 0;
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(WEB_OCR_CACHE_NAME);
      const files = [spec.detFile, spec.recFile, spec.dictFile];
      let allPresent = true;
      for (const f of files) {
        const match = await cache.match(webCacheKey(spec.id, f));
        if (!match) {
          allPresent = false;
          break;
        }
        const len = Number(match.headers.get('content-length') || 0);
        if (len > 0) installedBytes += len;
        else installedBytes += (await match.clone().arrayBuffer()).byteLength;
      }
      installed = allPresent;
      if (!installed) installedBytes = 0;
    } catch {
      installed = false;
      installedBytes = 0;
    }
  }
  return {
    id: spec.id,
    name: spec.name,
    version: spec.version,
    engine: spec.engine,
    description: spec.description,
    downloadBytes: spec.downloadBytes,
    installedBytes,
    installed,
    recommended: spec.recommended,
    languages: [...spec.languages],
    detFile: spec.detFile,
    recFile: spec.recFile,
    dictFile: spec.dictFile,
    localDir: '浏览器离线缓存 (Cache Storage)',
  };
}

export async function listOcrModels(): Promise<OcrModelInfo[]> {
  if (isTauriEnvironment()) {
    return api.workbenchOcrListModels();
  }
  return Promise.all(WEB_MODEL_CATALOG.map(inspectWebModel));
}

export function resolveReadyOcrModel(
  models: OcrModelInfo[],
  preferredId?: string,
): OcrModelInfo | null {
  if (preferredId) {
    const exact = models.find((m) => m.id === preferredId && m.installed);
    if (exact) return exact;
  }
  return models.find((m) => m.installed && m.recommended) ?? models.find((m) => m.installed) ?? null;
}

export async function downloadOcrModel(
  modelId: string,
  onProgress?: (progress: OcrModelDownloadProgress) => void,
): Promise<OcrModelInfo> {
  if (isTauriEnvironment()) {
    const unlisten = await listen<OcrModelDownloadProgress>(
      'ocr-model-download-progress',
      (event) => {
        if (event.payload.modelId === modelId) {
          onProgress?.(event.payload);
        }
      },
    );
    try {
      return await api.workbenchOcrDownloadModel(modelId);
    } finally {
      unlisten();
    }
  }

  const spec = WEB_MODEL_CATALOG.find((m) => m.id === modelId);
  if (!spec) throw new Error(`未找到指定的 OCR 模型: ${modelId}`);
  if (typeof caches === 'undefined') {
    throw new Error('当前浏览器环境不支持离线缓存存储，请在桌面应用内下载 OCR 模型');
  }

  webDownloadAbort?.abort();
  const ac = new AbortController();
  webDownloadAbort = ac;

  try {
    const cache = await caches.open(WEB_OCR_CACHE_NAME);
    const files = [spec.detFile, spec.recFile, spec.dictFile];
    let downloadedSum = 0;

    for (let fi = 0; fi < files.length; fi++) {
      const fileName = files[fi];
      let saved = false;
      let lastErr = '';
      for (const mirror of spec.fileMirrors) {
        ac.signal.throwIfAborted();
        onProgress?.({
          modelId,
          downloaded: downloadedSum,
          total: spec.downloadBytes,
          percent: Math.round((downloadedSum / spec.downloadBytes) * 90),
          phase: 'downloading',
          mirrorLabel: mirror.label,
          message: `正在从 ${mirror.label} 下载 ${fileName} (${fi + 1}/${files.length})…`,
        });
        try {
          const res = await fetch(`${mirror.baseUrl}${fileName}`, { signal: ac.signal });
          if (!res.ok) {
            lastErr = `${mirror.label} HTTP ${res.status}`;
            continue;
          }
          const buf = await res.arrayBuffer();
          downloadedSum += buf.byteLength;
          await cache.put(
            webCacheKey(modelId, fileName),
            new Response(buf, {
              headers: {
                'content-length': String(buf.byteLength),
                'content-type': fileName.endsWith('.txt')
                  ? 'text/plain; charset=utf-8'
                  : 'application/octet-stream',
              },
            }),
          );
          saved = true;
          break;
        } catch (err) {
          if (ac.signal.aborted) throw new Error('已取消模型下载');
          lastErr = err instanceof Error ? err.message : String(err);
        }
      }
      if (!saved) {
        throw new Error(`下载 ${fileName} 失败：${lastErr || '所有镜像均不可达'}`);
      }
    }

    onProgress?.({
      modelId,
      downloaded: spec.downloadBytes,
      total: spec.downloadBytes,
      percent: 100,
      phase: 'done',
      mirrorLabel: 'CDN',
      message: `${spec.name} 已下载就绪`,
    });
    return inspectWebModel(spec);
  } finally {
    if (webDownloadAbort === ac) webDownloadAbort = null;
  }
}

export async function cancelOcrModelDownload(): Promise<void> {
  if (isTauriEnvironment()) {
    await api.workbenchOcrCancelDownload();
    return;
  }
  webDownloadAbort?.abort();
}

export async function deleteOcrModel(modelId: string): Promise<OcrModelInfo> {
  if (isTauriEnvironment()) {
    return api.workbenchOcrDeleteModel(modelId);
  }
  const spec = WEB_MODEL_CATALOG.find((m) => m.id === modelId);
  if (!spec) throw new Error(`未找到指定的 OCR 模型: ${modelId}`);
  if (typeof caches !== 'undefined') {
    const cache = await caches.open(WEB_OCR_CACHE_NAME);
    for (const f of [spec.detFile, spec.recFile, spec.dictFile]) {
      await cache.delete(webCacheKey(modelId, f));
    }
  }
  return inspectWebModel(spec);
}

export interface LoadedOcrModelAssets {
  model: OcrModelInfo;
  detBytes: Uint8Array;
  recBytes: Uint8Array;
  dictText: string;
}

export async function loadOcrModelAssets(modelId: string): Promise<LoadedOcrModelAssets> {
  const models = await listOcrModels();
  const model = models.find((m) => m.id === modelId);
  if (!model || !model.installed) {
    throw new Error('本地 OCR 模型尚未下载，请先选择并下载模型');
  }

  if (isTauriEnvironment()) {
    const [detBytes, recBytes, dictBytes] = await Promise.all([
      api.workbenchOcrReadModelFileRaw(model.id, model.detFile),
      api.workbenchOcrReadModelFileRaw(model.id, model.recFile),
      api.workbenchOcrReadModelFileRaw(model.id, model.dictFile),
    ]);
    return {
      model,
      detBytes,
      recBytes,
      dictText: new TextDecoder('utf-8').decode(dictBytes),
    };
  }

  const cache = await caches.open(WEB_OCR_CACHE_NAME);
  const [detRes, recRes, dictRes] = await Promise.all([
    cache.match(webCacheKey(model.id, model.detFile)),
    cache.match(webCacheKey(model.id, model.recFile)),
    cache.match(webCacheKey(model.id, model.dictFile)),
  ]);
  if (!detRes || !recRes || !dictRes) {
    throw new Error('浏览器 OCR 模型缓存不完整，请重新下载模型');
  }
  const [detBuf, recBuf, dictText] = await Promise.all([
    detRes.arrayBuffer(),
    recRes.arrayBuffer(),
    dictRes.text(),
  ]);
  return {
    model,
    detBytes: new Uint8Array(detBuf),
    recBytes: new Uint8Array(recBuf),
    dictText,
  };
}
