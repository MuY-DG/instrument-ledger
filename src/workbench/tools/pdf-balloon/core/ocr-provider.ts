import type { Rect } from '../types';

/**
 * Phase 2 extension boundary for local offline ONNX OCR (RapidOCR / PP-OCRv4).
 * Phase 1 uses local PDF vector extraction first and exposes vector-page detection
 * so Phase 2 can plug in region OCR and full-page non-vector OCR with zero refactoring.
 */
export interface OcrTextBox {
  text: string;
  bbox: Rect;
  confidence: number;
  angleDeg?: number;
}

export interface OcrRegionRequest {
  imagePng: Uint8Array;
  pageNumber: number;
  region: Rect;
  /** Try rotating cropped region 0/90/270 deg for vertical engineering dimensions */
  tryRotations?: boolean;
}

export interface OcrPageRequest {
  imagePng: Uint8Array;
  pageNumber: number;
  pageWidth: number;
  pageHeight: number;
  dpi: number;
}

export interface OcrEngineStatus {
  available: boolean;
  engine: 'none' | 'rapidocr-onnx';
  message: string;
}

export interface OcrProvider {
  getStatus(): Promise<OcrEngineStatus>;
  recognizeRegion(request: OcrRegionRequest): Promise<OcrTextBox[]>;
  recognizePage(request: OcrPageRequest): Promise<OcrTextBox[]>;
}

/**
 * Default stub provider for Phase 1 until RapidOCR / PP-OCRv4 ONNX runtime is wired in Phase 2.
 */
export const placeholderOcrProvider: OcrProvider = {
  async getStatus(): Promise<OcrEngineStatus> {
    return {
      available: false,
      engine: 'none',
      message: '本地 RapidOCR / PP-OCRv4 引擎将在 Phase 2 接入',
    };
  },
  async recognizeRegion(): Promise<OcrTextBox[]> {
    return [];
  },
  async recognizePage(): Promise<OcrTextBox[]> {
    return [];
  },
};
