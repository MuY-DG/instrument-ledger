import { DEFAULT_KEY_SYMBOL_FILTER, DEFAULT_STYLE } from '../types';
import type { KeySymbolFilter, MarkerStyle, ToleranceStandard, ViewDisplayMode } from '../types';
import { normalizeImageBudgetMode, type ImageBudgetMode } from './image-budget';
import { DEFAULT_PAGE_SPACING, MAX_PAGE_SPACING, type PageSpacing } from './geometry';
import {
  DEFAULT_STANDARD_ID,
  getDefaultToleranceStandards,
  normalizeToleranceStandards,
  resolveActiveToleranceStandard,
} from './tolerance-rules';
import {
  DEFAULT_LINKED_FIELDS,
  MAX_BORDER_WIDTH,
  MAX_MARKER_SIZE,
  MAX_TEXT_SIZE,
  MIN_BORDER_WIDTH,
  MIN_MARKER_SIZE,
  MIN_TEXT_SIZE,
  isLinkActive,
  normalizeLinkedFields,
  roundPt,
  type LinkedStyleFields,
} from './marker-size';
export const PREFERENCES_KEY = 'folio:workspace-preferences:v1';
export const EXPORT_DPIS = [25, 50, 72, 96, 100, 150, 300, 400, 600, 800, 1200, 1600, 2400, 3200];
export interface ExportPreferences {
  format: 'jpg' | 'png' | 'webp';
  dpi: string;
  quality: number;
  annotations: boolean;
  budgetMode: ImageBudgetMode;
  exportExcel: boolean;
  embedImageInExcel: boolean;
}
export interface WorkspacePreferences {
  version: 1;
  sidebarOpen: boolean;
  sidebarTab: 'pages' | 'markers';
  inspectorPlacement: 'toolbar' | 'sidebar';
  showToolWindowNames: boolean;
  simplifiedPalette: boolean;
  wheelZoom: boolean;
  wheelResize: boolean;
  linked: boolean;
  linkedFields: LinkedStyleFields;
  zoomMode: 'fit' | 'custom';
  zoomScale: number;
  pageSpacing: PageSpacing;
  markerStyle: MarkerStyle;
  imageExport: ExportPreferences;
  editablePdf: boolean;
  autoRenumberOnDelete: boolean;
  autoBalloonSize: number;
  viewMode: ViewDisplayMode;
  showBalloons: boolean;
  showDimensionLabels: boolean;
  showDimensionHighlights: boolean;
  showLeaderLines: boolean;
  gdtBlankMode: boolean;
  keySymbolFilter: KeySymbolFilter;
  toleranceStandards: ToleranceStandard[];
  activeToleranceStandardId: string;
  activeOcrModelId: string;
  revealAnimationEnabled: boolean;
  /** Interval in ms between markers popping in during auto-recognize / full-page OCR (20..400) */
  revealAnimationSpeed: number;
  revealFollowCamera: boolean;
}
export const DEFAULT_PREFERENCES: WorkspacePreferences = {
  version: 1,
  sidebarOpen: false,
  sidebarTab: 'pages',
  inspectorPlacement: 'toolbar',
  showToolWindowNames: false,
  simplifiedPalette: false,
  wheelZoom: false,
  wheelResize: true,
  linked: true,
  linkedFields: DEFAULT_LINKED_FIELDS,
  zoomMode: 'fit',
  zoomScale: 1,
  pageSpacing: DEFAULT_PAGE_SPACING,
  markerStyle: DEFAULT_STYLE,
  imageExport: {
    format: 'jpg',
    dpi: 'auto',
    quality: 0.95,
    annotations: true,
    budgetMode: 'auto',
    exportExcel: false,
    embedImageInExcel: true,
  },
  editablePdf: false,
  autoRenumberOnDelete: true,
  autoBalloonSize: 14,
  viewMode: 'balloon',
  showBalloons: true,
  showDimensionLabels: true,
  showDimensionHighlights: true,
  showLeaderLines: true,
  gdtBlankMode: false,
  keySymbolFilter: DEFAULT_KEY_SYMBOL_FILTER,
  toleranceStandards: getDefaultToleranceStandards(),
  activeToleranceStandardId: DEFAULT_STANDARD_ID,
  activeOcrModelId: 'ppocr-v4-zh',
  revealAnimationEnabled: true,
  revealAnimationSpeed: 75,
  revealFollowCamera: true,
};
const record = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const number = (v: unknown, fallback: number, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
const boolean = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);
const color = (v: unknown, fallback: string | null) =>
  v === null || (typeof v === 'string' && /^#[\da-f]{6}$/i.test(v))
    ? (v as string | null)
    : fallback;
export function normalizePreferences(value: unknown): WorkspacePreferences {
  const v = record(value),
    d = DEFAULT_PREFERENCES,
    style = record(v.markerStyle),
    image = record(v.imageExport),
    spacing = record(v.pageSpacing),
    keyFilter = record(v.keySymbolFilter);
  const legacyLinked = boolean(v.linked, d.linked);
  const linkedFields = normalizeLinkedFields(v.linkedFields, legacyLinked);
  const toleranceStandards = normalizeToleranceStandards(v.toleranceStandards);
  const activeToleranceStandardId = resolveActiveToleranceStandard(
    toleranceStandards,
    typeof v.activeToleranceStandardId === 'string' ? v.activeToleranceStandardId : undefined,
  ).id;
  return {
    version: 1,
    sidebarOpen: boolean(v.sidebarOpen, d.sidebarOpen),
    sidebarTab: v.sidebarTab === 'markers' ? 'markers' : 'pages',
    inspectorPlacement: v.inspectorPlacement === 'sidebar' ? 'sidebar' : 'toolbar',
    showToolWindowNames: boolean(v.showToolWindowNames, d.showToolWindowNames),
    simplifiedPalette: boolean(v.simplifiedPalette, d.simplifiedPalette),
    wheelZoom: boolean(v.wheelZoom, d.wheelZoom),
    wheelResize: boolean(v.wheelResize, d.wheelResize),
    editablePdf: boolean(v.editablePdf, d.editablePdf),
    autoRenumberOnDelete: boolean(v.autoRenumberOnDelete, d.autoRenumberOnDelete),
    autoBalloonSize: roundPt(
      number(v.autoBalloonSize, d.autoBalloonSize, MIN_MARKER_SIZE, MAX_MARKER_SIZE),
    ),
    viewMode: v.viewMode === 'original' ? 'original' : 'balloon',
    showBalloons: boolean(v.showBalloons, d.showBalloons),
    showDimensionLabels: boolean(v.showDimensionLabels, d.showDimensionLabels),
    showDimensionHighlights: boolean(v.showDimensionHighlights, d.showDimensionHighlights),
    showLeaderLines: boolean(v.showLeaderLines, d.showLeaderLines),
    gdtBlankMode: boolean(v.gdtBlankMode, d.gdtBlankMode),
    keySymbolFilter: {
      bracket: boolean(keyFilter.bracket, DEFAULT_KEY_SYMBOL_FILTER.bracket),
      sc: boolean(keyFilter.sc, DEFAULT_KEY_SYMBOL_FILTER.sc),
      cc: boolean(keyFilter.cc, DEFAULT_KEY_SYMBOL_FILTER.cc),
    },
    toleranceStandards,
    activeToleranceStandardId,
    activeOcrModelId:
      typeof v.activeOcrModelId === 'string' && v.activeOcrModelId.trim()
        ? v.activeOcrModelId.trim()
        : d.activeOcrModelId,
    revealAnimationEnabled: boolean(v.revealAnimationEnabled, d.revealAnimationEnabled),
    revealAnimationSpeed: Math.round(number(v.revealAnimationSpeed, d.revealAnimationSpeed, 20, 400)),
    revealFollowCamera: boolean(v.revealFollowCamera, d.revealFollowCamera),
    linked: isLinkActive(linkedFields),
    linkedFields,
    zoomMode: v.zoomMode === 'custom' ? 'custom' : 'fit',
    zoomScale: number(v.zoomScale, 1, 0.1, 32),
    pageSpacing: {
      paddingX: number(spacing.paddingX, d.pageSpacing.paddingX, 0, MAX_PAGE_SPACING),
      paddingY: number(spacing.paddingY, d.pageSpacing.paddingY, 0, MAX_PAGE_SPACING),
      gap: number(spacing.gap, d.pageSpacing.gap, 0, MAX_PAGE_SPACING),
    },
    markerStyle: {
      size: roundPt(number(style.size, DEFAULT_STYLE.size, MIN_MARKER_SIZE, MAX_MARKER_SIZE)),
      textSize: roundPt(number(style.textSize, DEFAULT_STYLE.textSize, MIN_TEXT_SIZE, MAX_TEXT_SIZE)),
      borderWidth: roundPt(
        number(style.borderWidth, DEFAULT_STYLE.borderWidth, MIN_BORDER_WIDTH, MAX_BORDER_WIDTH),
      ),
      borderColor: color(style.borderColor, DEFAULT_STYLE.borderColor),
      fillColor: color(style.fillColor, DEFAULT_STYLE.fillColor),
      textColor: color(style.textColor, DEFAULT_STYLE.textColor) ?? DEFAULT_STYLE.textColor,
    },
    imageExport: {
      format: image.format === 'png' || image.format === 'webp' ? image.format : 'jpg',
      dpi: image.dpi === 'auto' ||
        (/^[1-9]\d{0,3}$/.test(String(image.dpi)) && Number(image.dpi) <= 3200)
        ? String(image.dpi)
        : 'auto',
      quality: [1, 0.98, 0.95, 0.9].includes(Number(image.quality)) ? Number(image.quality) : 0.95,
      annotations: boolean(image.annotations, true),
      budgetMode: normalizeImageBudgetMode(image.budgetMode),
      exportExcel: boolean(image.exportExcel, d.imageExport.exportExcel),
      embedImageInExcel: boolean(image.embedImageInExcel, d.imageExport.embedImageInExcel),
    },
  };
}
export function readPreferences(): WorkspacePreferences {
  try {
    const saved = localStorage.getItem(PREFERENCES_KEY);
    if (saved) return normalizePreferences(JSON.parse(saved));
    return normalizePreferences({
      inspectorPlacement: localStorage.getItem('folio:inspector-placement'),
    });
  } catch {
    return normalizePreferences(undefined);
  }
}
export function writePreferences(value: WorkspacePreferences) {
  try {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify(value));
  } catch {
    /* Layout is usable even when browser storage is blocked. */
  }
}
