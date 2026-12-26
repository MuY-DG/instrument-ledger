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

/** Key-characteristic symbol categories for the Key Dimension Recognition Edition (重点尺寸识别版) */
export type KeySymbolKind = 'bracket' | 'sc' | 'cc';

export interface KeySymbolFilter {
  /** Bracketed number tags: 【3】, [3], ［3］, 〔3〕, 〖3〗, [1], etc. */
  bracket: boolean;
  /** SC (Significant Characteristic / 重要特性): ▽ hollow downward triangle */
  sc: boolean;
  /** CC (Critical Characteristic / 关键特性): ▼ solid filled downward triangle */
  cc: boolean;
}

export const DEFAULT_KEY_SYMBOL_FILTER: KeySymbolFilter = {
  bracket: true,
  sc: true,
  cc: true,
};

/** Normal dimension feature prefix symbols (Ø = 直径, R = 半径, plus spherical SØ / SR) */
export type DimensionFeatureSymbol = 'Ø' | 'R' | 'SØ' | 'SR';

export interface MarkerDimension {
  /** Raw extracted drawing text (e.g. "[3]1190.1±1.5", "16*Ø26", "R11.85", "⌖ Ø0.2 A B") */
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
  /** Normal dimension prefix symbol when applicable (Ø: 直径, R: 半径, SØ: 球径, SR: 球半径) */
  featureSymbol?: DimensionFeatureSymbol;
  /** Detected GD&T special symbol (one of the 14 ISO/ASME geometric tolerance symbols, e.g. "⏥", "⌖") */
  gdtSymbol?: string;
  /** True when a GD&T special tolerance specifies a cylindrical/spherical Ø tolerance zone (e.g. ⌖ Ø0.2) */
  gdtDiameterZone?: boolean;
  /** Parsed datum references for a GD&T special tolerance (e.g. "A", "A|B", "A-B") */
  gdtDatum?: string;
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
