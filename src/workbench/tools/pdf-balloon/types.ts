import type { PDFDocumentProxy } from 'pdfjs-dist';

export interface MarkerStyle {
  size: number;
  textSize: number;
  borderWidth: number;
  borderColor: string | null;
  fillColor: string | null;
  textColor: string;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ToleranceRange {
  /** Inclusive lower bound in mm (min <= d) */
  min: number;
  /** Exclusive upper bound in mm (d < max), or null for open-ended upper bound */
  max: number | null;
  /** Positive upper tolerance (+Tol) */
  tolPlus: number;
  /** Positive lower tolerance magnitude (-Tol, matches template B - D formula) */
  tolMinus: number;
}

export interface ToleranceStandard {
  id: string;
  name: string;
  builtin?: boolean;
  ranges: ToleranceRange[];
}

export type DimensionSourceKind = 'explicit' | 'standard' | 'gdt' | 'manual';

export interface MarkerDimension {
  /** Raw extracted drawing text (e.g. "[3]1190.1±1.5", "16*Ø26", "⏥ 3.5") */
  rawText: string;
  /** Pure numeric nominal value (written to Excel DIMENSION column B) */
  nominal: number | null;
  /** Upper tolerance (+Tol, written to Excel column C) */
  tolPlus: number | null;
  /** Lower tolerance magnitude (-Tol, written to Excel column D, positive for -b) */
  tolMinus: number | null;
  /** Rule origin used to derive tolerances */
  sourceKind: DimensionSourceKind;
  /** Stripped key-characteristic prefix if present (e.g. "[3]", "▽", "▼") */
  prefixTag?: string;
  /** Detected GD&T special symbol if applicable (e.g. "⏥", "⌖") */
  gdtSymbol?: string;
  /** Highlight bounding box in PDF viewport scale=1 coordinates (excluding [N] prefix) */
  bbox?: Rect;
  /** Reserved for Phase 2 region OCR fallback */
  ocrPending?: boolean;
}

export interface Marker extends MarkerStyle {
  id: string;
  page: number;
  x: number;
  y: number;
  number: number;
  dimension?: MarkerDimension;
}

export interface PageInfo {
  number: number;
  width: number;
  height: number;
  rotation: number;
}

export interface PdfSession {
  id: string;
  draftId?: string;
  draftRevision?: number;
  draftBaseline?: string;
  doc: PDFDocumentProxy;
  bytes: Uint8Array;
  name: string;
  pages: PageInfo[];
  compatibility: boolean;
  resourceErrors: Set<string>;
  password?: string;
  importedMarkers?: Marker[];
  importedNextNumber?: number;
}

export type Tool = 'select' | 'marker' | 'hand' | 'ocr-region';
export type ViewDisplayMode = 'balloon' | 'original';

export const DEFAULT_STYLE: MarkerStyle = {
  size: 28,
  textSize: 14,
  borderWidth: 1.5,
  borderColor: '#dc4c3e',
  fillColor: '#ffffff',
  textColor: '#dc4c3e',
};

export interface DocumentView {
  page: number;
  scale: number;
  zoomMode: 'fit' | 'custom';
  x?: number;
  y?: number;
}
