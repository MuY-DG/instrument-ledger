import {
  DEFAULT_KEY_SYMBOL_FILTER,
  type DimensionFeatureSymbol,
  type DimensionSourceKind,
  type KeySymbolFilter,
  type KeySymbolKind,
  type MarkerDimension,
  type Rect,
  type ToleranceRange,
  type ToleranceStandard,
} from '../types';
import {
  CANONICAL_GDT_SYMBOLS,
  GDT_CATEGORIES,
  NORMAL_DIMENSION_SYMBOLS,
  SPECIAL_TOLERANCE_SYMBOLS,
  canonicalizeGdtSymbol,
  getFeatureSymbolLabel,
  getGdtSymbolMeta,
  type GdtSymbolChar,
} from './gdt-symbols';

export {
  CANONICAL_GDT_SYMBOLS,
  GDT_CATEGORIES,
  NORMAL_DIMENSION_SYMBOLS,
  SPECIAL_TOLERANCE_SYMBOLS,
  canonicalizeGdtSymbol,
  getFeatureSymbolLabel,
  getGdtSymbolMeta,
};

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

/** The 14 standard GD&T special tolerance symbols + accepted Unicode fallback aliases */
export const GDT_SYMBOLS = [
  ...CANONICAL_GDT_SYMBOLS,
  '⎯',
  '▱',
  '⏊',
  '‖',
  '⊕',
  '≡',
] as const;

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
  const top = sorted[sorted.length - 1];
  if (top && nominal >= top.min) {
    return { tolPlus: top.tolPlus, tolMinus: top.tolMinus };
  }
  return null;
}

export interface KeyCharacteristicSymbolMeta {
  kind: KeySymbolKind;
  glyph: string;
  label: string;
  shortLabel: string;
  description: string;
}

export const KEY_CHARACTERISTIC_SYMBOLS: readonly KeyCharacteristicSymbolMeta[] = [
  {
    kind: 'bracket',
    glyph: '【3】',
    label: '方括号重点编号',
    shortLabel: '【N】/ [N]',
    description: '识别 【3】、[3]、［3］、〔3〕、〖3〗 等带编号方括号重点尺寸',
  },
  {
    kind: 'sc',
    glyph: '▽',
    label: 'SC 重要特性',
    shortLabel: '▽ SC',
    description: '识别 ▽ 空心倒三角（文本、矢量路径及扫描图）标记的重要功能与配合尺寸',
  },
  {
    kind: 'cc',
    glyph: '▼',
    label: 'CC 关键特性',
    shortLabel: '▼ CC',
    description: '识别 ▼ 实心倒三角（文本、矢量路径及扫描图）标记的安全与关键特性尺寸',
  },
];

const BRACKET_KEY_PREFIX_RE = /[\[［【〔〖]\s*\d{1,3}\s*[\]］】〕〗]/;
const SC_KEY_PREFIX_RE = /[▽∇▿]/;
const CC_KEY_PREFIX_RE = /[▼▾]/;

/**
 * Classifies a dimension's key-characteristic prefix tag into its primary kind:
 * - 'cc' (▼ critical characteristic — highest priority when combined)
 * - 'sc' (▽ significant characteristic)
 * - 'bracket' (【3】 / [3] / ［3］ / 〔3〕 / 〖3〗 numbered bracket tag)
 */
export function classifyKeySymbolPrefix(prefixTag?: string): KeySymbolKind | null {
  if (!prefixTag) return null;
  if (CC_KEY_PREFIX_RE.test(prefixTag)) return 'cc';
  if (SC_KEY_PREFIX_RE.test(prefixTag)) return 'sc';
  if (BRACKET_KEY_PREFIX_RE.test(prefixTag)) return 'bracket';
  return null;
}

export function getMatchedKeySymbolKinds(prefixTag?: string): KeySymbolKind[] {
  if (!prefixTag) return [];
  const kinds: KeySymbolKind[] = [];
  if (CC_KEY_PREFIX_RE.test(prefixTag)) kinds.push('cc');
  if (SC_KEY_PREFIX_RE.test(prefixTag)) kinds.push('sc');
  if (BRACKET_KEY_PREFIX_RE.test(prefixTag)) kinds.push('bracket');
  return kinds;
}

export function isKeyDimension(dim?: MarkerDimension): boolean {
  return classifyKeySymbolPrefix(dim?.prefixTag) !== null;
}

export function matchesKeySymbolFilter(
  dim: MarkerDimension | undefined,
  filter: KeySymbolFilter = DEFAULT_KEY_SYMBOL_FILTER,
): boolean {
  if (!dim?.prefixTag) return false;
  const kinds = getMatchedKeySymbolKinds(dim.prefixTag);
  if (!kinds.length) return false;
  return kinds.some((k) => filter[k]);
}

export function normalizeAsciiDigits(input: string): string {
  return input
    .replace(/[\uFF10-\uFF19]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/\uFF0E/g, '.')
    .replace(/\uFF0B/g, '+')
    .replace(/[\uFF0D\u2212\u2013]/g, '-')
    .replace(/\uFF3B/g, '[')
    .replace(/\uFF3D/g, ']')
    .replace(/[\u2207\u25BF]/g, '▽')
    .replace(/\u25BE/g, '▼')
    .replace(/[\u00D7\uFF0A]/g, '*')
    .replace(/%%[cC]/g, 'Ø')
    .replace(/[∅⌀ΦφϕФфø]/g, 'Ø')
    // OCR often reads Ø as Greek θ right before digits
    .replace(/θ(?=\s*\d)/g, 'Ø')
    // OCR often misreads thin SimSun/FangSong '±' as '士', '土', or '干' between digits
    .replace(/(\d)\s*[士土]\s*(\d)/g, '$1±$2')
    .replace(/(\d)\s*干\s*(0?\.\d+)/g, '$1±$2')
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
  // Dates: 2026/2/1, 2025-07-18, 2027.06.12, 2026年12月12日
  /\b\d{4}[/-]\d{1,2}[/-]\d{1,2}\b/,
  /\b(?:19|20)\d{2}\.\d{1,2}\.\d{1,2}\b/,
  /\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日/,
  // Part numbers / long serials: 840013201-00, 7160100051
  /\b\d{6,}(?:-\d+)?\b/,
  // Ratios / page counts: 1:1, 2:1, 1:1.5, 1/3
  /^\s*\d+(?:\.\d+)?\s*[:：]\s*\d+(?:\.\d+)?\s*$/,
  /^\s*\d+\s*\/\s*\d+\s*$/,
  // Tolerance table interval formulas: 0≤d<6mm, 6<=d<30
  /[≤<>]\s*d\s*[≤<>]/i,
  // Surface roughness callouts: Ra1.6, Rz6.3, Rt10 (must NOT be misparsed as Radius R!)
  /^\s*R[aztpmq]\s*\d/i,
  // Engineering standards / electrical / material test units
  /(?:GB\/T|ISO\s*\d|UL\s*94|ROHS|SVHC|REACH|CP65|CPK|VDC|V\s*DC|MPA|KJ\/M|MΩ|Ω|MA\b|RFU\b|%RH|℃|°C|\d+\s*H\b|\d+\s*S\b)/i,
  // Numbered note / technical requirement prose lines: "1. 中文...", "(1) FOR THE PURPOSES...", "▼1、材质..."
  /^\s*(?:[▽▼]\s*)?(?:\(\s*\d{1,2}\s*\)|（\s*\d{1,2}\s*）|\d{1,2}\s*[.、)])\s*[A-Za-z\u4e00-\u9fa5]{2,}/,
];

/**
 * Chinese standalone engineering dimension callout prefixes commonly used on CAD views
 * (e.g. "减薄至1.50", "壁厚2.5", "料厚2.5", "孔深5.0", "槽宽3.0", "段差1.0", "圆角R2", "倒角C0.5").
 */
const CHINESE_DIM_PREFIX_RE =
  /^(?:局部)?(?:减薄[至到]?|打薄[至到]?|压薄[至到]?|冲薄[至到]?|拉薄[至到]?|压扁[至到]?|压平[至到]?|壁厚|料厚|板厚|总厚|残厚|余厚|厚度?|孔深|槽深|压深|沉深|沉孔深|埋深|压印深|拉深|深度?|槽宽|带宽|筋宽|筋厚|总宽|宽度?|总长|长度?|总高|凸包高|高度?|中心距|间距|节距|边距|间隙|段差|台阶|落差|孔径|内径|外径|倒圆|圆角|圆弧|折弯半径|倒角|约)\s*[:：]?\s*(?=(?:\d|S?Ø|SR|R\s*\d|C\s*\d|M\s*\d))/i;

/**
 * Standard engineering dimension suffixes that still represent normal linear / Ø / R dimensions
 * (e.g. "13.25 T.S.", "13.25 t.s", "10 TYP.", "25 REF.", "R3 MAX.", "Ø8 THRU").
 */
export const DIMENSION_SUFFIX_REGEX =
  /^(?:T\.?\s*S\.?|TYP\.?|REF\.?|MAX\.?|MIN\.?|BSC\.?|BASIC|THRU|THROUGH|SLOT|CBORE|CSK|DEEP|SQ\.?|NOM\.?|S\.?\s*F\.?|T\.?\s*P\.?|C\.?\s*L\.?|EQ\.?\s*SP\.?|参考|理论|均布|对称|贯穿|通孔|通)$/i;

const TRAILING_DIM_SUFFIX_RE =
  /(?:\s*(?:\(\s*)?(?:T\.?\s*S\.?|TYP\.?|REF\.?|MAX\.?|MIN\.?|BSC\.?|BASIC|THRU|THROUGH|SLOT|CBORE|CSK|DEEP|SQ\.?|NOM\.?|S\.?\s*F\.?|T\.?\s*P\.?|C\.?\s*L\.?|EQ\.?\s*SP\.?|参考|理论|均布|对称|贯穿|通孔|通)(?:\s*\))?)*$/i;

function parseSignedNumber(token: string): number {
  const cleaned = token.replace(/°/g, '').replace(/\s+/g, '');
  const v = Number(cleaned);
  return Object.is(v, -0) ? 0 : v;
}

function normalizeDatumString(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .replace(/[\u24C2\u24C1\u24C8\u24C5\u24BB\u24CA]/g, '')
    .replace(/\((?:M|L|S|P|F|U)\)/gi, '')
    .split(/[|\s,;/]+/)
    .map((tok) => {
      const upper = tok.trim().toUpperCase();
      // Handle CAD circled modifier letters glued to datum (e.g. SolidWorks "BⓂ" extracted as "BM")
      const gluedMod = upper.match(/^([A-Z]\d?)[MLSPFU]$/);
      if (gluedMod) return gluedMod[1];
      return upper;
    })
    .filter((tok) => /^[A-Z]\d?(?:-[A-Z]\d?)?$/.test(tok));
  if (!cleaned.length) return undefined;
  return cleaned.join('|');
}

function parseGdtBody(
  body: string,
  options: {
    rawText: string;
    bodyStartIndex: number;
    prefixTag?: string;
    gdtSymbol: GdtSymbolChar;
    gdtDatum?: string;
    gdtDiameterZone?: boolean;
    gdtBlank?: boolean;
  },
): ParsedDimensionResult | null {
  const work = body.replace(/^\|+\s*/, '').replace(/\s*\|+$/, '').trim();
  if (!work) return null;

  // Allow GD&T tolerance values with:
  // - optional S?Ø cylindrical/spherical tolerance zone
  // - numeric tolerance value (optionally per-unit /100 or /25*25)
  // - optional modifiers (Ⓜ, Ⓛ, Ⓢ, Ⓟ, Ⓕ, Ⓤ, (M), (L), (S), CZ, UZ, SZ)
  // - optional datum references separated by whitespace or '|' (e.g. "A", "A B", "A|B|C", "A-B")
  const match = work.match(
    /^(S?Ø)?\s*(\d+(?:\.\d+)?)(?:\s*\/\s*\d+(?:\.\d+)?(?:\s*\*\s*\d+(?:\.\d+)?)?)?(?:\s*(?:[ⓂⓁⓈⓅⒻⓊ]|\([MLSPFU]\)|CZ|UZ|SZ))*(?:\s*[|\s]\s*([A-Z]\d?(?:-[A-Z]\d?)?(?:[ⓂⓁⓈ]|\([MLS]\))?(?:\s*[|\s]\s*[A-Z]\d?(?:-[A-Z]\d?)?(?:[ⓂⓁⓈ]|\([MLS]\))?)*))?$/i,
  );
  if (!match) return null;

  const value = roundMetric(Number(match[2]));
  if (!Number.isFinite(value) || value < 0 || value > 10000) return null;

  const gdtDiameterZone = Boolean(options.gdtDiameterZone || match[1]);
  const gdtDatum = normalizeDatumString(options.gdtDatum ?? match[3]);

  return {
    bodyStartIndex: options.bodyStartIndex,
    bodyEndIndex: options.rawText.length,
    dimension: {
      rawText: options.rawText,
      nominal: options.gdtBlank ? null : value,
      tolPlus: options.gdtBlank ? null : 0,
      tolMinus: options.gdtBlank ? null : value,
      sourceKind: 'gdt',
      ...(options.prefixTag ? { prefixTag: options.prefixTag } : {}),
      gdtSymbol: options.gdtSymbol,
      ...(gdtDiameterZone ? { gdtDiameterZone: true } : {}),
      ...(gdtDatum ? { gdtDatum } : {}),
    },
  };
}

/**
 * Parse a drawing annotation string into structured MarkerDimension fields.
 * - The 14 geometric tolerance symbols are classified as Special Symbols (`sourceKind: 'gdt'`).
 * - `Ø` (直径) and `R` (半径) are classified as Normal Dimensions (`sourceKind: 'standard' | 'explicit'`)
 *   with `featureSymbol: 'Ø' | 'R'` preserved for display while keeping `nominal` pure numeric.
 * Returns null if the text does not represent a valid engineering dimension or GD&T callout.
 */
export function parseDimensionText(
  rawInput: string,
  standard: ToleranceStandard,
  options: {
    forceGdt?: boolean;
    gdtSymbol?: string;
    gdtDatum?: string;
    gdtDiameterZone?: boolean;
    gdtBlank?: boolean;
  } = {},
): ParsedDimensionResult | null {
  const rawText = rawInput.trim();
  if (!rawText) return null;

  const normalizedRaw = normalizeAsciiDigits(rawText);
  // Rescue top-to-bottom OCR combined order where upper deviation precedes nominal + lower deviation
  // (e.g. "+0.1 2*Ø4.5-0.25" -> "2*Ø4.5 +0.1 -0.25", "+0.2 ▽4*R23.85 -0" -> "▽4*R23.85 +0.2 -0").
  const reorderedStacked = normalizedRaw.match(
    /^([+-]\s*(?:\d+(?:\.\d+)?|\.\d+)°?)\s+(.+?)\s*([+-]\s*(?:\d+(?:\.\d+)?|\.\d+)°?)$/,
  );
  const normalized =
    reorderedStacked && /\d/.test(reorderedStacked[2])
      ? `${reorderedStacked[2].trim()} ${reorderedStacked[1].trim()} ${reorderedStacked[3].trim()}`
      : normalizedRaw;
  if (!options.forceGdt && DISALLOWED_PATTERNS.some((re) => re.test(normalized))) {
    return null;
  }

  // 1. Strip key-characteristic prefixes: [N] / 【N】 / ［N］ / 〔N〕 / 〖N〗 (e.g. [3], 【3】), ▽, ▼
  let cursor = 0;
  const prefixes: string[] = [];
  while (cursor < normalized.length) {
    const slice = normalized.slice(cursor);
    const bracketMatch = slice.match(/^(\s*([\[【〔〖])\s*(\d{1,3})\s*([\]】〕〗])\s*)/);
    if (bracketMatch) {
      const openCh = bracketMatch[2];
      const numStr = bracketMatch[3];
      const closeCh = bracketMatch[4];
      // Preserve lenticular 【N】 when either bracket is lenticular/CJK, otherwise keep standard [N]
      const canonicalTag =
        openCh === '【' || closeCh === '】' || openCh === '〔' || closeCh === '〕' || openCh === '〖' || closeCh === '〗'
          ? `【${numStr}】`
          : `[${numStr}]`;
      prefixes.push(canonicalTag);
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

  // 2. Check the 14 GD&T Special Tolerance Symbols (explicit leading symbol or forced by control frame)
  let detectedGdtSymbol: GdtSymbolChar | null = options.gdtSymbol
    ? canonicalizeGdtSymbol(options.gdtSymbol, { allowLooseAliases: true })
    : null;

  if (!detectedGdtSymbol) {
    const leadDouble = body.slice(0, 2);
    if (leadDouble === '↗↗') {
      detectedGdtSymbol = '⌰';
      body = body.slice(2).trim();
    } else if ((leadDouble === '//' || leadDouble === '||') && (options.forceGdt || /^(\/\/|\|\|)\s*\|/.test(body))) {
      detectedGdtSymbol = '∥';
      body = body.slice(2).trim();
    } else if (/^[—─━⎯]\s*(?:\|\s*)?(?:S?Ø)?\d/.test(body)) {
      detectedGdtSymbol = '⏤';
      body = body.slice(1).trim();
    } else {
      const firstChar = Array.from(body)[0] ?? '';
      const canonical = canonicalizeGdtSymbol(firstChar, { allowLooseAliases: options.forceGdt });
      if (canonical) {
        detectedGdtSymbol = canonical;
        body = body.slice(firstChar.length).trim();
      }
    }
  } else {
    // Strip leading symbol if also present at start of body
    const leadDouble = body.slice(0, 2);
    if (leadDouble === '↗↗' || leadDouble === '//' || leadDouble === '||') {
      body = body.slice(2).trim();
    } else {
      const firstChar = Array.from(body)[0] ?? '';
      if (canonicalizeGdtSymbol(firstChar, { allowLooseAliases: true })) {
        body = body.slice(firstChar.length).trim();
      }
    }
  }

  if (options.forceGdt || detectedGdtSymbol) {
    const gdtRes = parseGdtBody(body, {
      rawText,
      bodyStartIndex,
      prefixTag,
      gdtSymbol: detectedGdtSymbol ?? '⏥',
      gdtDatum: options.gdtDatum,
      gdtDiameterZone: options.gdtDiameterZone,
      gdtBlank: options.gdtBlank,
    });
    if (gdtRes) return gdtRes;
    if (options.forceGdt) return null;
  }

  // Strip outer reference parentheses e.g. "(R11.85)", "(Ø20)", "(29±0.1)", and stray OCR border bars
  let work = body.replace(/[\]|]+$/g, '').trim();
  if (work.startsWith('(') && work.endsWith(')')) {
    work = work.slice(1, -1).trim();
  }

  // Reject surface roughness (e.g. Ra1.6, Rz6.3) even inside parentheses
  if (/^R[aztpmq]\s*\d/i.test(work)) return null;

  // 3. Strip optional reference tag, quantity multiplier & Chinese engineering callout prefix
  // Examples: "a 2*4-6.65", "a Ø3", "2*38-Ø3", "2*34-5.65", "16*Ø26", "4-Ø10", "4xØ10", "4-R3", "2X R5", "减薄至1.50"
  work = work.replace(/^[a-z]\s+(?=(?:\d+\s*[*xX-]|S?Ø|SR|直径|半径|R\s*\d))/i, '');
  work = work.replace(/^\d+\s*[*xX]\s*\d+\s*-\s*/, '');
  work = work.replace(/^\d+\s*[*xX]\s*/, '');
  work = work.replace(/^\d+\s*-\s*(?=(?:S?Ø|SR\s*\d|R\s*\d|M\d|C\d|直径|半径))/i, '');
  work = work.replace(CHINESE_DIM_PREFIX_RE, '');

  // Extract & classify normal dimension feature prefix (Ø: 直径, R: 半径, SØ: 球径, SR: 球半径)
  let featureSymbol: DimensionFeatureSymbol | undefined;
  if (/^(?:SØ|球径)\s*(?=\d)/i.test(work)) {
    featureSymbol = 'SØ';
    work = work.replace(/^(?:SØ|球径)\s*/i, '');
  } else if (/^(?:Ø|直径|DIA\.?)\s*(?=\d)/i.test(work)) {
    featureSymbol = 'Ø';
    work = work.replace(/^(?:Ø|直径|DIA\.?)\s*/i, '');
  } else if (/^(?:SR|球半径)\s*(?=\d)/i.test(work)) {
    featureSymbol = 'SR';
    work = work.replace(/^(?:SR|球半径)\s*/i, '');
  } else if (/^(?:R|半径|RAD\.?)\s*(?=\d)/i.test(work)) {
    featureSymbol = 'R';
    work = work.replace(/^(?:R|半径|RAD\.?)\s*/i, '');
  } else {
    work = work.replace(/^(?:M|C(?=\d)|⌴|⌵)\s*/i, '');
  }

  // Strip trailing engineering dimension suffixes (e.g. "13.25 T.S.", "13.25±0.1 T.S.", "10 TYP.", "25 REF.")
  const workNoSuffix = work.replace(TRAILING_DIM_SUFFIX_RE, '').trim();

  // 4. Explicit symmetric tolerance: nominal ± tol (trailing Chinese craft notes allowed & stripped)
  const symMatch = workNoSuffix.match(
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
          ...(featureSymbol ? { featureSymbol } : {}),
        },
      };
    }
  }

  // 5. Explicit asymmetric / unilateral tolerance: nominal +a / -b (at least one explicit + or - sign)
  // Supports degree-suffixed angular tolerances ("89° +1.0° -.0°", "90° +1° -0°") and leading-dot decimals ("-.0", "+.5")
  const asymMatch = workNoSuffix.match(
    /^(\d+(?:\.\d+)?)\s*(?:mm|°)?\s*([+-]\s*(?:\d+(?:\.\d+)?|\.\d+)|(?:0(?:\.0+)?|\.0+))\s*(?:mm|°)?\s*(?:[/,\s]+)\s*([+-]\s*(?:\d+(?:\.\d+)?|\.\d+)|(?:0(?:\.0+)?|\.0+))(?:\s*(?:mm|°))?(?:\s*[\u4e00-\u9fa5/（）()A-Za-z0-9、，,;；.-]*)?$/,
  );
  if (asymMatch && (/[+-]/.test(asymMatch[2]) || /[+-]/.test(asymMatch[3]))) {
    const nominal = roundMetric(Number(asymMatch[1]));
    const d1 = parseSignedNumber(asymMatch[2]);
    const d2 = parseSignedNumber(asymMatch[3]);
    if (Number.isFinite(nominal) && Number.isFinite(d1) && Number.isFinite(d2)) {
      const upper = Math.max(d1, d2);
      const lower = Math.min(d1, d2);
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
          ...(featureSymbol ? { featureSymbol } : {}),
        },
      };
    }
  }

  // 6. Plain unindicated dimension: extract nominal & look up active tolerance standard
  // Supports common engineering suffixes like "13.25 T.S.", "13.25 t.s", "10 TYP.", "25 REF.", "Ø8 THRU"
  const plainMatch = workNoSuffix.match(/^(\d+(?:\.\d+)?)\s*(?:mm|°)?$/i);
  if (plainMatch) {
    // Reject bare zero-padded table/revision serial codes like "00", "01", "02", "03", "04"
    // (real engineering dimensions never lead with zero without a decimal point like "0.2").
    if (!featureSymbol && !prefixTag && /^0\d+$/.test(plainMatch[1])) {
      return null;
    }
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
        ...(featureSymbol ? { featureSymbol } : {}),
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
    const zone = dim.gdtDiameterZone ? 'Ø' : '';
    const datum = dim.gdtDatum ? ` ${dim.gdtDatum}` : '';
    return `${sym}${zone}${nom}${datum} (0/-${formatNumberCompact(tm ?? dim.nominal)})`;
  }
  const feat = dim.featureSymbol ?? '';
  if (tp === null && tm === null) return `${feat}${nom}`;
  if (tp !== null && tm !== null && tp === tm && tp >= 0) {
    return `${feat}${nom} ±${formatNumberCompact(tp)}`;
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
  return `${feat}${nom} ${upperStr}/${lowerStr}`;
}

export interface FormattedDimensionParts {
  nominalText: string;
  /** Pure numeric / Ø-prefixed value text WITHOUT the leading GD&T symbol (for SVG icon + text rendering) */
  valueText: string;
  tolText: string;
  fullText: string;
  shortKindLabel: string;
  prefixTag?: string;
  keyKind?: KeySymbolKind;
  gdtSymbol?: GdtSymbolChar;
  gdtSymbolName?: string;
  gdtDiameterZone?: boolean;
  gdtDatum?: string;
  featureSymbol?: DimensionFeatureSymbol;
}

export function formatDimensionParts(dim?: MarkerDimension): FormattedDimensionParts {
  const keyKind = classifyKeySymbolPrefix(dim?.prefixTag) ?? undefined;
  if (!dim || dim.nominal === null) {
    const canonicalSym =
      dim?.sourceKind === 'gdt'
        ? (canonicalizeGdtSymbol(dim.gdtSymbol, { allowLooseAliases: true }) ?? '⏥')
        : undefined;
    const meta = canonicalSym ? getGdtSymbolMeta(canonicalSym) : undefined;
    const manualLabel =
      !canonicalSym && dim?.sourceKind === 'manual' && dim.rawText.trim()
        ? dim.rawText.trim().length > 28
          ? `${dim.rawText.trim().slice(0, 27)}…`
          : dim.rawText.trim()
        : '';
    return {
      nominalText: canonicalSym ? `${canonicalSym} 待填` : manualLabel,
      valueText: canonicalSym ? '待填' : manualLabel,
      tolText: '',
      fullText: canonicalSym ? `${canonicalSym} 待填` : manualLabel,
      shortKindLabel: dim ? dimensionShortKindLabel(dim.sourceKind) : '未识别',
      ...(dim?.prefixTag ? { prefixTag: dim.prefixTag } : {}),
      ...(keyKind ? { keyKind } : {}),
      ...(canonicalSym ? { gdtSymbol: canonicalSym, gdtSymbolName: meta?.name } : {}),
    };
  }
  const nom = formatNumberCompact(dim.nominal);
  const tp = dim.tolPlus;
  const tm = dim.tolMinus;
  const canonicalSym =
    dim.sourceKind === 'gdt'
      ? (canonicalizeGdtSymbol(dim.gdtSymbol, { allowLooseAliases: true }) ?? '⏥')
      : undefined;
  const meta = canonicalSym ? getGdtSymbolMeta(canonicalSym) : undefined;
  const feat = dim.sourceKind !== 'gdt' ? dim.featureSymbol : undefined;

  const valueText =
    dim.sourceKind === 'gdt'
      ? `${dim.gdtDiameterZone ? 'Ø' : ''}${nom}`
      : `${feat ?? ''}${nom}`;

  const nominalText = canonicalSym ? `${canonicalSym} ${valueText}` : valueText;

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
    valueText,
    tolText,
    fullText: tolText ? `${nominalText} ${tolText}` : nominalText,
    shortKindLabel: dimensionShortKindLabel(dim.sourceKind),
    ...(dim.prefixTag ? { prefixTag: dim.prefixTag } : {}),
    ...(keyKind ? { keyKind } : {}),
    ...(canonicalSym ? { gdtSymbol: canonicalSym, gdtSymbolName: meta?.name } : {}),
    ...(dim.gdtDiameterZone ? { gdtDiameterZone: true } : {}),
    ...(dim.gdtDatum ? { gdtDatum: dim.gdtDatum } : {}),
    ...(feat ? { featureSymbol: feat } : {}),
  };
}

export function dimensionShortKindLabel(kind: DimensionSourceKind): string {
  switch (kind) {
    case 'explicit':
      return '自带';
    case 'standard':
      return '约定';
    case 'gdt':
      return '特殊';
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
      return '特殊符号';
    case 'manual':
      return '手动修改';
  }
}

export function dimensionDetailedLabel(dim?: MarkerDimension): string {
  if (!dim) return '未识别';
  if (dim.sourceKind === 'gdt') {
    const meta = getGdtSymbolMeta(dim.gdtSymbol);
    return meta ? `特殊 · ${meta.name}` : '特殊符号';
  }
  const base = dimensionSourceLabel(dim.sourceKind);
  if (dim.featureSymbol) {
    return `${getFeatureSymbolLabel(dim.featureSymbol)} · ${base}`;
  }
  return base;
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
  const featureSymbol: DimensionFeatureSymbol | undefined =
    v.featureSymbol === 'Ø' ||
    v.featureSymbol === 'R' ||
    v.featureSymbol === 'SØ' ||
    v.featureSymbol === 'SR'
      ? v.featureSymbol
      : undefined;
  const gdtSymbol =
    typeof v.gdtSymbol === 'string' && v.gdtSymbol
      ? (canonicalizeGdtSymbol(v.gdtSymbol, { allowLooseAliases: true }) ?? v.gdtSymbol)
      : undefined;
  const gdtDatum = typeof v.gdtDatum === 'string' && v.gdtDatum.trim() ? v.gdtDatum.trim() : undefined;
  return {
    rawText,
    nominal,
    tolPlus,
    tolMinus,
    sourceKind,
    ...(typeof v.prefixTag === 'string' && v.prefixTag ? { prefixTag: v.prefixTag } : {}),
    ...(featureSymbol ? { featureSymbol } : {}),
    ...(gdtSymbol ? { gdtSymbol } : {}),
    ...(v.gdtDiameterZone === true ? { gdtDiameterZone: true } : {}),
    ...(gdtDatum ? { gdtDatum } : {}),
    ...(bbox ? { bbox } : {}),
    ...(v.ocrPending === true ? { ocrPending: true } : {}),
  };
}
