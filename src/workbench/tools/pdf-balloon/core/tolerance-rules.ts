import type {
  DimensionSourceKind,
  MarkerDimension,
  Rect,
  ToleranceRange,
  ToleranceStandard,
} from '../types';

export const DEFAULT_STANDARD_ID = 'default-standard-v2';
export const LEGACY_STANDARD_ID = 'builtin-standard-legacy';

export const BUILTIN_TOLERANCE_STANDARDS: ToleranceStandard[] = [
  {
    id: DEFAULT_STANDARD_ID,
    name: '默认未注公差（新版）',
    builtin: true,
    ranges: [
      { min: 0, max: 6, tolPlus: 0.1, tolMinus: 0.1 },
      { min: 6, max: 30, tolPlus: 0.2, tolMinus: 0.2 },
      { min: 30, max: 120, tolPlus: 0.25, tolMinus: 0.25 },
      { min: 120, max: 400, tolPlus: 0.3, tolMinus: 0.3 },
      { min: 400, max: 1000, tolPlus: 0.5, tolMinus: 0.5 },
      { min: 1000, max: 2000, tolPlus: 0.8, tolMinus: 0.8 },
    ],
  },
  {
    id: LEGACY_STANDARD_ID,
    name: '旧版未注公差（备用）',
    builtin: true,
    ranges: [
      { min: 0, max: 6, tolPlus: 0.1, tolMinus: 0.1 },
      { min: 6, max: 30, tolPlus: 0.2, tolMinus: 0.2 },
      { min: 30, max: 120, tolPlus: 0.3, tolMinus: 0.3 },
      { min: 120, max: 400, tolPlus: 0.5, tolMinus: 0.5 },
      { min: 400, max: 1000, tolPlus: 0.8, tolMinus: 0.8 },
      { min: 1000, max: null, tolPlus: 1.2, tolMinus: 1.2 },
    ],
  },
];

export const GDT_SYMBOLS = [
  '⏥', // Flatness 平面度
  '▱', // Parallelogram flatness fallback
  '⌖', // Position 位置度
  '◎', // Concentricity 同轴度/同心度
  '○', // Circularity 圆度
  '⌭', // Cylindricity 圆柱度
  '⏤', // Straightness 直线度
  '⊥', // Perpendicularity 垂直度
  '∥', // Parallelism 平行度
  '∠', // Angularity 倾斜度
  '↗', // Circular runout 圆跳动
  '⌰', // Total runout 全跳动
  '⌒', // Profile of a line 线轮廓度
  '⌓', // Profile of a surface 面轮廓度
  '⌯', // Symmetry 对称度
  '⌴', // Counterbore
  '⌵', // Countersink
  '⏊', // Perpendicularity alt
] as const;

const GDT_SYMBOL_SET = new Set<string>(GDT_SYMBOLS);

function roundMetric(value: number): number {
  const rounded = Math.round(value * 100000) / 100000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function cloneToleranceStandard(std: ToleranceStandard): ToleranceStandard {
  return {
    id: std.id,
    name: std.name,
    ...(std.builtin ? { builtin: true } : {}),
    ranges: std.ranges.map((r) => ({ ...r })),
  };
}

export function getDefaultToleranceStandards(): ToleranceStandard[] {
  return BUILTIN_TOLERANCE_STANDARDS.map(cloneToleranceStandard);
}

function normalizeRange(raw: unknown): ToleranceRange | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const min = typeof r.min === 'number' && Number.isFinite(r.min) && r.min >= 0 ? r.min : null;
  const max =
    r.max === null || r.max === undefined || r.max === ''
      ? null
      : typeof r.max === 'number' && Number.isFinite(r.max) && r.max > 0
        ? r.max
        : null;
  const tolPlus =
    typeof r.tolPlus === 'number' && Number.isFinite(r.tolPlus) && r.tolPlus >= 0
      ? roundMetric(r.tolPlus)
      : null;
  const tolMinus =
    typeof r.tolMinus === 'number' && Number.isFinite(r.tolMinus) && r.tolMinus >= 0
      ? roundMetric(r.tolMinus)
      : null;
  if (min === null || tolPlus === null || tolMinus === null) return null;
  if (max !== null && max <= min) return null;
  return { min, max, tolPlus, tolMinus };
}

export function normalizeToleranceStandards(raw: unknown): ToleranceStandard[] {
  const defaults = getDefaultToleranceStandards();
  if (!Array.isArray(raw) || !raw.length) return defaults;
  const parsed: ToleranceStandard[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
    const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : '';
    if (!id || !name || seen.has(id)) continue;
    const ranges = Array.isArray(obj.ranges)
      ? obj.ranges.map(normalizeRange).filter((r): r is ToleranceRange => r !== null)
      : [];
    if (!ranges.length) continue;
    ranges.sort((a, b) => a.min - b.min);
    seen.add(id);
    parsed.push({
      id,
      name,
      ...(obj.builtin === true || id === DEFAULT_STANDARD_ID || id === LEGACY_STANDARD_ID
        ? { builtin: true }
        : {}),
      ranges,
    });
  }
  if (!parsed.some((s) => s.id === DEFAULT_STANDARD_ID)) {
    parsed.unshift(cloneToleranceStandard(BUILTIN_TOLERANCE_STANDARDS[0]));
  }
  return parsed.length ? parsed : defaults;
}

export function resolveActiveToleranceStandard(
  standards: ToleranceStandard[],
  activeId?: string,
): ToleranceStandard {
  return (
    standards.find((s) => s.id === activeId) ??
    standards.find((s) => s.id === DEFAULT_STANDARD_ID) ??
    standards[0] ??
    cloneToleranceStandard(BUILTIN_TOLERANCE_STANDARDS[0])
  );
}

/**
 * Look up unindicated tolerance for a nominal dimension d (mm).
 * Intervals follow standard left-closed right-open convention: min <= d < max.
 */
export function lookupTolerance(
  nominal: number,
  standard: ToleranceStandard,
): { tolPlus: number; tolMinus: number } | null {
  if (!Number.isFinite(nominal) || nominal < 0 || !standard.ranges.length) return null;
  const sorted = [...standard.ranges].sort((a, b) => a.min - b.min);
  for (const r of sorted) {
    if (nominal >= r.min && (r.max === null || nominal < r.max)) {
      return { tolPlus: r.tolPlus, tolMinus: r.tolMinus };
    }
  }
  // If value meets or exceeds the top finite ceiling (e.g. d >= 2000 on 1000<=d<2000),
  // gracefully fall back to the highest bracket rather than leaving tolerances blank.
  const top = sorted[sorted.length - 1];
  if (top && nominal >= top.min) {
    return { tolPlus: top.tolPlus, tolMinus: top.tolMinus };
  }
  return null;
}

export function normalizeAsciiDigits(input: string): string {
  return input
    .replace(/[\uFF10-\uFF19]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/\uFF0E/g, '.')
    .replace(/\uFF0B/g, '+')
    .replace(/[\uFF0D\u2212\u2013]/g, '-')
    .replace(/\uFF3B/g, '[')
    .replace(/\uFF3D/g, ']')
    .replace(/[\u00D7\uFF0A]/g, '*')
    .replace(/[∅ΦφФø]/g, 'Ø')
    .replace(/(\d)\s*[士土]\s*(\d)/g, '$1±$2')
    .replace(/\u00A0/g, ' ');
}

export interface ParsedDimensionResult {
  dimension: Omit<MarkerDimension, 'bbox'>;
  /** Character index in the original raw string where the effective dimension body starts (after [N] / ▽) */
  bodyStartIndex: number;
  /** Character index in the original raw string where the effective dimension body ends (before trailing CJK notes) */
  bodyEndIndex: number;
}

const DISALLOWED_PATTERNS: RegExp[] = [
  // Dates: 2026/2/1, 2025-07-18
  /\b\d{4}[/-]\d{1,2}[/-]\d{1,2}\b/,
  // Part numbers / long serials: 840013201-00, 7160100051
  /\b\d{6,}(?:-\d+)?\b/,
  // Ratios / page counts: 1:1, 2:1, 1:1.5, 1/3
  /^\s*\d+(?:\.\d+)?\s*[:：]\s*\d+(?:\.\d+)?\s*$/,
  /^\s*\d+\s*\/\s*\d+\s*$/,
  // Tolerance table interval formulas: 0≤d<6mm, 6<=d<30
  /[≤<>]\s*d\s*[≤<>]/i,
  // Engineering standards / electrical / material test units
  /(?:GB\/T|ISO\s*\d|UL\s*94|ROHS|SVHC|REACH|CP65|CPK|VDC|V\s*DC|MPA|KJ\/M|MΩ|Ω|MA\b|%RH|℃|°C|\d+\s*H\b|\d+\s*S\b)/i,
  // Section numbers like "1." or "12." followed by Chinese prose
  /^\s*\d+\.\s*[\u4e00-\u9fa5]/,
];

function parseSignedNumber(token: string): number {
  const cleaned = token.replace(/\s+/g, '');
  const v = Number(cleaned);
  return Object.is(v, -0) ? 0 : v;
}

/**
 * Parse a drawing annotation string into structured MarkerDimension fields.
 * Returns null if the text does not represent a valid engineering dimension or GD&T callout.
 */
export function parseDimensionText(
  rawInput: string,
  standard: ToleranceStandard,
  options: { forceGdt?: boolean; gdtSymbol?: string; gdtBlank?: boolean } = {},
): ParsedDimensionResult | null {
  const rawText = rawInput.trim();
  if (!rawText) return null;

  const normalized = normalizeAsciiDigits(rawText);
  if (!options.forceGdt && DISALLOWED_PATTERNS.some((re) => re.test(normalized))) {
    return null;
  }

  // 1. Strip key-characteristic prefixes: [number] (e.g. [1], [3]), ▽, ▼ — completely ignored for rule matching.
  let cursor = 0;
  const prefixes: string[] = [];
  while (cursor < normalized.length) {
    const slice = normalized.slice(cursor);
    const bracketMatch = slice.match(/^(\s*\[\s*\d+\s*\]\s*)/);
    if (bracketMatch) {
      prefixes.push(bracketMatch[1].trim());
      cursor += bracketMatch[1].length;
      continue;
    }
    const triMatch = slice.match(/^(\s*[▽▼]\s*)/);
    if (triMatch) {
      prefixes.push(triMatch[1].trim());
      cursor += triMatch[1].length;
      continue;
    }
    break;
  }

  const bodyStartIndex = cursor;
  const prefixTag = prefixes.length ? prefixes.join('') : undefined;
  let body = normalized.slice(cursor).trim();
  if (!body) return null;

  // 2. Check GD&T special symbols (either explicit leading Unicode symbol or forced by vector frame detection)
  let detectedGdtSymbol = options.gdtSymbol;
  if (!detectedGdtSymbol && body.length > 0 && GDT_SYMBOL_SET.has(body[0])) {
    detectedGdtSymbol = body[0];
  }
  // Handle em-dash / straightness bar ONLY when followed by whitespace + pure numeric value
  if (!detectedGdtSymbol && /^—\s*Ø?\d/.test(body)) {
    detectedGdtSymbol = '⏤';
    body = body.slice(1).trim();
  } else if (detectedGdtSymbol && body.length > 0 && GDT_SYMBOL_SET.has(body[0])) {
    body = body.slice(1).trim();
  }

  if (options.forceGdt || detectedGdtSymbol) {
    const gdtValMatch = body.match(/^(?:S?Ø)?\s*(\d+(?:\.\d+)?)(?:\s*(?:[ⓂⓁⓈ]|[A-Z](?:\s+[A-Z])*))?$/);
    if (gdtValMatch) {
      const value = roundMetric(Number(gdtValMatch[1]));
      if (Number.isFinite(value) && value >= 0) {
        return {
          bodyStartIndex,
          bodyEndIndex: rawText.length,
          dimension: {
            rawText,
            nominal: options.gdtBlank ? null : value,
            tolPlus: options.gdtBlank ? null : 0,
            tolMinus: options.gdtBlank ? null : value,
            sourceKind: 'gdt',
            ...(prefixTag ? { prefixTag } : {}),
            gdtSymbol: detectedGdtSymbol ?? '⏥',
          },
        };
      }
    }
    if (options.forceGdt) return null;
  }

  // Strip outer reference parentheses e.g. "(R11.85)" or "(29±0.1)", and stray OCR border brackets
  let work = body.replace(/[\]|]+$/g, '').trim();
  if (work.startsWith('(') && work.endsWith(')')) {
    work = work.slice(1, -1).trim();
  }

  // 3. Strip optional reference tag + quantity multiplier + feature prefix
  // Examples: "a 2*4-6.65", "a Ø3", "2*38-Ø3", "2*34-5.65", "16*Ø26", "8*30.8", "直径3", "R11.85"
  work = work.replace(/^[a-z]\s+(?=(?:\d+\s*\*|Ø|直径|半径|R\d))/i, '');
  work = work.replace(/^\d+\s*\*\s*\d+\s*-\s*/, '');
  work = work.replace(/^\d+\s*\*\s*/, '');
  work = work.replace(/^(?:S?Ø|SR|R|M|C(?=\d)|直径|半径|深度?|厚度?)\s*/i, '');

  // 4. Explicit symmetric tolerance: nominal ± tol (trailing Chinese craft notes allowed & stripped)
  const symMatch = work.match(
    /^(\d+(?:\.\d+)?)\s*(?:mm|°)?\s*±\s*(\d+(?:\.\d+)?)(?:\s*(?:mm|°))?(?:\s*[\u4e00-\u9fa5/（）()A-Za-z0-9、，,;；.-]*)?$/,
  );
  if (symMatch) {
    const nominal = roundMetric(Number(symMatch[1]));
    const tol = roundMetric(Number(symMatch[2]));
    if (Number.isFinite(nominal) && Number.isFinite(tol)) {
      const coreEnd = computeCoreEndIndex(rawText, bodyStartIndex, symMatch[1], symMatch[2], '±');
      return {
        bodyStartIndex,
        bodyEndIndex: coreEnd,
        dimension: {
          rawText,
          nominal,
          tolPlus: tol,
          tolMinus: tol,
          sourceKind: 'explicit',
          ...(prefixTag ? { prefixTag } : {}),
        },
      };
    }
  }

  // 5. Explicit asymmetric / unilateral tolerance: nominal +a / -b (at least one explicit + or - sign)
  const asymMatch = work.match(
    /^(\d+(?:\.\d+)?)\s*(?:mm|°)?\s*([+-]\s*\d+(?:\.\d+)?|0(?:\.0+)?)\s*(?:[/,\s]+)\s*([+-]\s*\d+(?:\.\d+)?|0(?:\.0+)?)(?:\s*(?:mm|°))?(?:\s*[\u4e00-\u9fa5/（）()A-Za-z0-9、，,;；.-]*)?$/,
  );
  if (asymMatch && (/[+-]/.test(asymMatch[2]) || /[+-]/.test(asymMatch[3]))) {
    const nominal = roundMetric(Number(asymMatch[1]));
    const d1 = parseSignedNumber(asymMatch[2]);
    const d2 = parseSignedNumber(asymMatch[3]);
    if (Number.isFinite(nominal) && Number.isFinite(d1) && Number.isFinite(d2)) {
      const upper = Math.max(d1, d2);
      const lower = Math.min(d1, d2);
      // Template checks MAX > B + C and MIN < B - D, so C = upper, D = -lower.
      const tolPlus = roundMetric(upper);
      const tolMinus = roundMetric(-lower);
      const coreEnd = computeAsymCoreEndIndex(rawText, bodyStartIndex, asymMatch[1], asymMatch[2], asymMatch[3]);
      return {
        bodyStartIndex,
        bodyEndIndex: coreEnd,
        dimension: {
          rawText,
          nominal,
          tolPlus,
          tolMinus,
          sourceKind: 'explicit',
          ...(prefixTag ? { prefixTag } : {}),
        },
      };
    }
  }

  // 6. Plain unindicated dimension: extract nominal & look up active tolerance standard
  const plainMatch = work.match(/^(\d+(?:\.\d+)?)\s*(?:mm|°)?$/i);
  if (plainMatch) {
    const nominal = roundMetric(Number(plainMatch[1]));
    if (!Number.isFinite(nominal) || nominal <= 0 || nominal > 100000) return null;
    const lookedUp = lookupTolerance(nominal, standard);
    return {
      bodyStartIndex,
      bodyEndIndex: rawText.length,
      dimension: {
        rawText,
        nominal,
        tolPlus: lookedUp ? lookedUp.tolPlus : null,
        tolMinus: lookedUp ? lookedUp.tolMinus : null,
        sourceKind: 'standard',
        ...(prefixTag ? { prefixTag } : {}),
      },
    };
  }

  return null;
}

function computeCoreEndIndex(
  rawText: string,
  bodyStartIndex: number,
  nominalStr: string,
  tolStr: string,
  sep: string,
): number {
  const after = normalizeAsciiDigits(rawText.slice(bodyStartIndex));
  const sepIdx = after.indexOf(sep);
  if (sepIdx >= 0) {
    const tolIdx = after.indexOf(tolStr, sepIdx + sep.length);
    if (tolIdx >= 0) {
      return Math.min(rawText.length, bodyStartIndex + tolIdx + tolStr.length);
    }
  }
  const nomIdx = after.indexOf(nominalStr);
  return nomIdx >= 0 ? Math.min(rawText.length, bodyStartIndex + nomIdx + nominalStr.length) : rawText.length;
}

function computeAsymCoreEndIndex(
  rawText: string,
  bodyStartIndex: number,
  nominalStr: string,
  tol1Str: string,
  tol2Str: string,
): number {
  const after = normalizeAsciiDigits(rawText.slice(bodyStartIndex));
  const nomIdx = after.indexOf(nominalStr);
  const searchFrom = nomIdx >= 0 ? nomIdx + nominalStr.length : 0;
  const t1Idx = after.indexOf(tol1Str, searchFrom);
  if (t1Idx >= 0) {
    const t2Idx = after.indexOf(tol2Str, t1Idx + tol1Str.length);
    if (t2Idx >= 0) {
      return Math.min(rawText.length, bodyStartIndex + t2Idx + tol2Str.length);
    }
    return Math.min(rawText.length, bodyStartIndex + t1Idx + tol1Str.length);
  }
  return nomIdx >= 0 ? Math.min(rawText.length, bodyStartIndex + nomIdx + nominalStr.length) : rawText.length;
}

/**
 * Recompute tolerances when switching the active unindicated tolerance standard.
 * Only recalculates items whose sourceKind === 'standard'; preserves explicit, GD&T, and manual overrides.
 */
export function recalculateMarkerDimension(
  dim: MarkerDimension,
  standard: ToleranceStandard,
): MarkerDimension {
  if (dim.sourceKind !== 'standard' || dim.nominal === null) return dim;
  const lookedUp = lookupTolerance(dim.nominal, standard);
  if (!lookedUp) return dim;
  if (dim.tolPlus === lookedUp.tolPlus && dim.tolMinus === lookedUp.tolMinus) return dim;
  return {
    ...dim,
    tolPlus: lookedUp.tolPlus,
    tolMinus: lookedUp.tolMinus,
  };
}

export function formatNumberCompact(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '';
  return String(roundMetric(value));
}

export function formatDimensionSummary(dim?: MarkerDimension): string {
  if (!dim || dim.nominal === null) {
    if (dim?.sourceKind === 'gdt') return `${dim.gdtSymbol ?? '⏥'} 待填`;
    return '';
  }
  const nom = formatNumberCompact(dim.nominal);
  const tp = dim.tolPlus;
  const tm = dim.tolMinus;
  if (dim.sourceKind === 'gdt') {
    const sym = dim.gdtSymbol ? `${dim.gdtSymbol} ` : '';
    return `${sym}${nom} (0/-${formatNumberCompact(tm ?? dim.nominal)})`;
  }
  if (tp === null && tm === null) return nom;
  if (tp !== null && tm !== null && tp === tm && tp >= 0) {
    return `${nom} ±${formatNumberCompact(tp)}`;
  }
  const upperStr = tp === null ? '0' : tp >= 0 ? `+${formatNumberCompact(tp)}` : formatNumberCompact(tp);
  const lowerStr =
    tm === null
      ? '-0'
      : tm === 0
        ? '-0'
        : tm > 0
          ? `-${formatNumberCompact(tm)}`
          : `+${formatNumberCompact(-tm)}`;
  return `${nom} ${upperStr}/${lowerStr}`;
}

export interface FormattedDimensionParts {
  nominalText: string;
  tolText: string;
  fullText: string;
  shortKindLabel: string;
}

export function formatDimensionParts(dim?: MarkerDimension): FormattedDimensionParts {
  if (!dim || dim.nominal === null) {
    return {
      nominalText: dim?.sourceKind === 'gdt' ? `${dim.gdtSymbol ?? '⏥'} 待填` : '',
      tolText: '',
      fullText: dim?.sourceKind === 'gdt' ? `${dim.gdtSymbol ?? '⏥'} 待填` : '',
      shortKindLabel: dim ? dimensionShortKindLabel(dim.sourceKind) : '未识别',
    };
  }
  const nom = formatNumberCompact(dim.nominal);
  const tp = dim.tolPlus;
  const tm = dim.tolMinus;
  const nominalText =
    dim.sourceKind === 'gdt' && dim.gdtSymbol ? `${dim.gdtSymbol} ${nom}` : nom;
  let tolText = '';
  if (dim.sourceKind === 'gdt') {
    tolText = `0 / -${formatNumberCompact(tm ?? dim.nominal)}`;
  } else if (tp !== null && tm !== null && tp === tm && tp >= 0) {
    tolText = `±${formatNumberCompact(tp)}`;
  } else if (tp !== null || tm !== null) {
    const upperStr = tp === null ? '0' : tp >= 0 ? `+${formatNumberCompact(tp)}` : formatNumberCompact(tp);
    const lowerStr =
      tm === null
        ? '-0'
        : tm === 0
          ? '-0'
          : tm > 0
            ? `-${formatNumberCompact(tm)}`
            : `+${formatNumberCompact(-tm)}`;
    tolText = `${upperStr} / ${lowerStr}`;
  }
  return {
    nominalText,
    tolText,
    fullText: tolText ? `${nominalText} ${tolText}` : nominalText,
    shortKindLabel: dimensionShortKindLabel(dim.sourceKind),
  };
}

export function dimensionShortKindLabel(kind: DimensionSourceKind): string {
  switch (kind) {
    case 'explicit':
      return '自带';
    case 'standard':
      return '约定';
    case 'gdt':
      return '形位';
    case 'manual':
      return '手动';
  }
}

export function dimensionSourceLabel(kind: DimensionSourceKind): string {
  switch (kind) {
    case 'explicit':
      return '自带公差';
    case 'standard':
      return '未注约定';
    case 'gdt':
      return '形位公差';
    case 'manual':
      return '手动修改';
  }
}

export function normalizeRect(value: unknown): Rect | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const r = value as Record<string, unknown>;
  if (
    typeof r.x === 'number' &&
    Number.isFinite(r.x) &&
    typeof r.y === 'number' &&
    Number.isFinite(r.y) &&
    typeof r.width === 'number' &&
    Number.isFinite(r.width) &&
    r.width >= 0 &&
    typeof r.height === 'number' &&
    Number.isFinite(r.height) &&
    r.height >= 0
  ) {
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  }
  return undefined;
}

export function normalizeMarkerDimension(value: unknown): MarkerDimension | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const sourceKind: DimensionSourceKind =
    v.sourceKind === 'explicit' ||
    v.sourceKind === 'standard' ||
    v.sourceKind === 'gdt' ||
    v.sourceKind === 'manual'
      ? v.sourceKind
      : 'manual';
  const nominal = typeof v.nominal === 'number' && Number.isFinite(v.nominal) ? v.nominal : null;
  const tolPlus = typeof v.tolPlus === 'number' && Number.isFinite(v.tolPlus) ? v.tolPlus : null;
  const tolMinus = typeof v.tolMinus === 'number' && Number.isFinite(v.tolMinus) ? v.tolMinus : null;
  const rawText = typeof v.rawText === 'string' ? v.rawText : '';
  const bbox = normalizeRect(v.bbox);
  return {
    rawText,
    nominal,
    tolPlus,
    tolMinus,
    sourceKind,
    ...(typeof v.prefixTag === 'string' && v.prefixTag ? { prefixTag: v.prefixTag } : {}),
    ...(typeof v.gdtSymbol === 'string' && v.gdtSymbol ? { gdtSymbol: v.gdtSymbol } : {}),
    ...(bbox ? { bbox } : {}),
    ...(v.ocrPending === true ? { ocrPending: true } : {}),
  };
}
