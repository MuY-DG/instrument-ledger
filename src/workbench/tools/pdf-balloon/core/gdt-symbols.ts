import type { DimensionFeatureSymbol } from '../types';

export type GdtSymbolChar =
  | '⏤'
  | '⏥'
  | '○'
  | '⌭'
  | '⊥'
  | '∥'
  | '∠'
  | '⌖'
  | '◎'
  | '⌯'
  | '↗'
  | '⌰'
  | '⌒'
  | '⌓';

export type GdtCategory = '形状' | '方向' | '位置' | '跳动' | '轮廓';

export interface GdtSymbolMeta {
  symbol: GdtSymbolChar;
  name: string;
  englishName: string;
  category: GdtCategory;
  featureType: string;
  datumRequirement: '否' | '是' | '可选';
  controls: string;
  example: string;
  aliases: readonly string[];
  gdtFontChars: readonly string[];
}

/**
 * The 14 standard ISO 1101 / ASME Y14.5 geometric tolerance symbols classified as
 * Special Symbols (特殊符号) in the PDF ballooning tool.
 */
export const SPECIAL_TOLERANCE_SYMBOLS: readonly GdtSymbolMeta[] = [
  {
    symbol: '⏤',
    name: '直线度',
    englishName: 'Straightness',
    category: '形状',
    featureType: '线要素 / 轴线',
    datumRequirement: '否',
    controls: '线要素或轴线的笔直程度',
    example: '导杆必须在衬套中自由滑动',
    aliases: ['⏤', '⎯', '─', '—', '━'],
    gdtFontChars: ['u'],
  },
  {
    symbol: '⏥',
    name: '平面度',
    englishName: 'Flatness',
    category: '形状',
    featureType: '表面',
    datumRequirement: '否',
    controls: '表面上所有点位于两个平行平面之间',
    example: '垫片配合面、机床安装面',
    aliases: ['⏥', '▱'],
    gdtFontChars: ['c'],
  },
  {
    symbol: '○',
    name: '圆度',
    englishName: 'Circularity',
    category: '形状',
    featureType: '表面',
    datumRequirement: '否',
    controls: '横截面位于两个同心圆之间',
    example: '活塞销孔、轴承滚道',
    aliases: ['○', '◯', '⚪'],
    gdtFontChars: ['e'],
  },
  {
    symbol: '⌭',
    name: '圆柱度',
    englishName: 'Cylindricity',
    category: '形状',
    featureType: '表面',
    datumRequirement: '否',
    controls: '整个圆柱面位于两个同轴圆柱之间',
    example: '液压缸孔、轴承座',
    aliases: ['⌭'],
    gdtFontChars: ['g'],
  },
  {
    symbol: '⊥',
    name: '垂直度',
    englishName: 'Perpendicularity',
    category: '方向',
    featureType: '表面 / 轴线',
    datumRequirement: '是',
    controls: '在公差带内特征与基准呈 90°',
    example: '螺栓装配用孔相对安装面垂直',
    aliases: ['⊥', '⏊', '┴'],
    gdtFontChars: ['b'],
  },
  {
    symbol: '∥',
    name: '平行度',
    englishName: 'Parallelism',
    category: '方向',
    featureType: '表面 / 轴线',
    datumRequirement: '是',
    controls: '在公差带内特征与基准平行',
    example: '两条配合导轨、槽的两相对侧',
    aliases: ['∥', '‖', '║'],
    gdtFontChars: ['f'],
  },
  {
    symbol: '∠',
    name: '倾斜度',
    englishName: 'Angularity',
    category: '方向',
    featureType: '表面 / 轴线',
    datumRequirement: '是',
    controls: '特征与基准呈指定角度',
    example: '斜安装面、锥孔',
    aliases: ['∠', '∟'],
    gdtFontChars: ['a'],
  },
  {
    symbol: '⌖',
    name: '位置度',
    englishName: 'Position',
    category: '位置',
    featureType: '尺寸要素',
    datumRequirement: '是',
    controls: '特征中心相对基准的真实位置',
    example: '螺栓孔组、销定位',
    aliases: ['⌖', '⊕'],
    gdtFontChars: ['j'],
  },
  {
    symbol: '◎',
    name: '同轴度',
    englishName: 'Concentricity',
    category: '位置',
    featureType: '尺寸要素',
    datumRequirement: '是',
    controls: '特征轴线与基准轴线重合',
    example: '轴承轴颈对中',
    aliases: ['◎', '◉'],
    gdtFontChars: ['r'],
  },
  {
    symbol: '⌯',
    name: '对称度',
    englishName: 'Symmetry',
    category: '位置',
    featureType: '尺寸要素',
    datumRequirement: '是',
    controls: '特征中心面与基准中心面重合',
    example: '键槽相对轴线居中',
    aliases: ['⌯', '≡'],
    gdtFontChars: ['i'],
  },
  {
    symbol: '↗',
    name: '圆跳动',
    englishName: 'Circular Runout',
    category: '跳动',
    featureType: '表面',
    datumRequirement: '是',
    controls: '旋转时单个截面上的总指示表读数',
    example: '轴承定位用轴肩',
    aliases: ['↗', '⬀'],
    gdtFontChars: ['h'],
  },
  {
    symbol: '⌰',
    name: '全跳动',
    englishName: 'Total Runout',
    category: '跳动',
    featureType: '表面',
    datumRequirement: '是',
    controls: '旋转时整个表面的 TIR（同时控制圆柱度和圆跳动）',
    example: '精密轴、主轴轴颈',
    aliases: ['⌰'],
    gdtFontChars: ['t'],
  },
  {
    symbol: '⌒',
    name: '线轮廓度',
    englishName: 'Profile of a Line',
    category: '轮廓',
    featureType: '任意',
    datumRequirement: '可选',
    controls: '特征的 2D 轮廓遵循真实轮廓',
    example: 'CAM 轮廓、复杂 2D 曲线',
    aliases: ['⌒', '∩', '◠'],
    gdtFontChars: ['k'],
  },
  {
    symbol: '⌓',
    name: '面轮廓度',
    englishName: 'Profile of a Surface',
    category: '轮廓',
    featureType: '任意',
    datumRequirement: '可选',
    controls: '3D 表面在公差带内遵循真实轮廓',
    example: '航空曲面、模腔、复杂 3D 几何',
    aliases: ['⌓'],
    gdtFontChars: ['d'],
  },
] as const;

export const GDT_CATEGORIES: readonly GdtCategory[] = ['形状', '方向', '位置', '跳动', '轮廓'];

export interface NormalDimensionSymbolMeta {
  symbol: DimensionFeatureSymbol;
  name: string;
  classification: string;
  description: string;
}

export const NORMAL_DIMENSION_SYMBOLS: readonly NormalDimensionSymbolMeta[] = [
  {
    symbol: 'Ø',
    name: '直径',
    classification: '普通尺寸',
    description: '识别 Ø / Φ / ∅ / ⌀ / 直径 / 4-Ø10 / 16*Ø26，按普通尺寸计算公差',
  },
  {
    symbol: 'R',
    name: '半径',
    classification: '普通尺寸',
    description: '识别 R / SR / 半径 / 4-R3 / R11.85，按普通尺寸计算公差',
  },
];

export const CANONICAL_GDT_SYMBOLS: readonly GdtSymbolChar[] = SPECIAL_TOLERANCE_SYMBOLS.map(
  (item) => item.symbol,
);

const META_BY_SYMBOL = new Map<string, GdtSymbolMeta>();
const ALIAS_TO_CANONICAL = new Map<string, GdtSymbolChar>();
const STRICT_LEADING_ALIAS_TO_CANONICAL = new Map<string, GdtSymbolChar>();

for (const meta of SPECIAL_TOLERANCE_SYMBOLS) {
  META_BY_SYMBOL.set(meta.symbol, meta);
  for (const alias of meta.aliases) {
    ALIAS_TO_CANONICAL.set(alias, meta.symbol);
    // Exclude dashes/line-art chars that could be negative signs or table borders outside a GD&T frame
    if (alias !== '─' && alias !== '—' && alias !== '━') {
      STRICT_LEADING_ALIAS_TO_CANONICAL.set(alias, meta.symbol);
    }
  }
}

/**
 * Standard AutoCAD / Inventor / ASME / SolidWorks GDT symbol font ASCII mappings
 * (gdt.shx, amgdt.ttf, AIGDT, SWGDT, Y14.5M).
 */
export const CAD_GDT_FONT_MAP: Readonly<Record<string, string>> = {
  a: '∠',
  b: '⊥',
  c: '⏥',
  d: '⌓',
  e: '○',
  f: '∥',
  g: '⌭',
  h: '↗',
  i: '⌯',
  j: '⌖',
  k: '⌒',
  l: 'Ⓛ',
  m: 'Ⓜ',
  n: 'Ø',
  p: 'Ⓟ',
  r: '◎',
  s: 'Ⓢ',
  t: '⌰',
  u: '⏤',
};

export function getGdtSymbolMeta(symbol?: string): GdtSymbolMeta | undefined {
  if (!symbol) return undefined;
  const canonical = canonicalizeGdtSymbol(symbol);
  return canonical ? META_BY_SYMBOL.get(canonical) : undefined;
}

export function canonicalizeGdtSymbol(
  input?: string,
  options: { allowLooseAliases?: boolean } = {},
): GdtSymbolChar | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (trimmed === '//' || trimmed === '||') return options.allowLooseAliases ? '∥' : null;
  if (trimmed === '↗↗') return '⌰';
  if (trimmed === '/○/' || trimmed === '/O/') return options.allowLooseAliases ? '⌭' : null;
  const first = Array.from(trimmed)[0] ?? '';
  const map = options.allowLooseAliases ? ALIAS_TO_CANONICAL : STRICT_LEADING_ALIAS_TO_CANONICAL;
  const direct = map.get(first);
  if (direct) return direct;
  if (options.allowLooseAliases && trimmed.length === 1) {
    const mapped = CAD_GDT_FONT_MAP[trimmed.toLowerCase()];
    if (mapped) return ALIAS_TO_CANONICAL.get(mapped) ?? null;
  }
  return null;
}

export function isGdtFontName(fontName?: string, fontFamily?: string): boolean {
  const combined = `${fontName ?? ''} ${fontFamily ?? ''}`;
  return /(?:amgdt|aigdt|swgdt|swgtol|swsym|bgdt|nxgdt|proegdt|y14\.?5|\bgdt\b|\bgtol\b|gdt[_-]|[_-]gdt|solidworks\s*(?:gdt|sym)|iso\s*gdt)/i.test(
    combined,
  );
}

/**
 * Decodes text encoded with CAD GD&T symbol fonts (e.g. AMGDT / gdt.shx / AIGDT)
 * into standard Unicode GD&T / Ø / modifier characters.
 */
export function decodeCadGdtFontText(str: string): string {
  let out = '';
  for (const ch of str) {
    const mapped = CAD_GDT_FONT_MAP[ch];
    out += mapped ?? ch;
  }
  return out;
}

export function getFeatureSymbolLabel(sym?: DimensionFeatureSymbol): string {
  switch (sym) {
    case 'Ø':
      return '直径';
    case 'R':
      return '半径';
    case 'SØ':
      return '球径';
    case 'SR':
      return '球半径';
    default:
      return '';
  }
}

// ============================================================================
// Hybrid 14-Symbol Geometric + Chamfer Distance Classifier (Vector & Raster)
// ============================================================================

export type SimpleSegment = [number, number, number, number];

export interface GdtSymbolClassification {
  symbol: GdtSymbolChar;
  confidence: number;
  score: number;
}

const GRID_N = 24;
const GRID_PAD = 3;
const GRID_SPAN = GRID_N - GRID_PAD * 2 - 1; // 17px active span inside 24x24

interface TemplateEntry {
  symbol: GdtSymbolChar;
  grid: Uint8Array;
  dt: Float32Array;
  inkCount: number;
}

let cachedTemplates: TemplateEntry[] | null = null;

function makeCircleSegs(cx: number, cy: number, r: number, steps = 28): SimpleSegment[] {
  const segs: SimpleSegment[] = [];
  for (let i = 0; i < steps; i++) {
    const a0 = (i / steps) * Math.PI * 2;
    const a1 = ((i + 1) / steps) * Math.PI * 2;
    segs.push([
      cx + Math.cos(a0) * r,
      cy + Math.sin(a0) * r,
      cx + Math.cos(a1) * r,
      cy + Math.sin(a1) * r,
    ]);
  }
  return segs;
}

function makeArcSegs(
  cx: number,
  cy: number,
  r: number,
  startRad: number,
  endRad: number,
  steps = 18,
): SimpleSegment[] {
  const segs: SimpleSegment[] = [];
  for (let i = 0; i < steps; i++) {
    const a0 = startRad + ((endRad - startRad) * i) / steps;
    const a1 = startRad + ((endRad - startRad) * (i + 1)) / steps;
    segs.push([
      cx + Math.cos(a0) * r,
      cy + Math.sin(a0) * r,
      cx + Math.cos(a1) * r,
      cy + Math.sin(a1) * r,
    ]);
  }
  return segs;
}

/**
 * Rasterizes vector segments into a centered, aspect-ratio-preserving 24x24 binary grid.
 */
export function rasterizeSegmentsToGrid24(segs: readonly SimpleSegment[]): {
  grid: Uint8Array;
  rawW: number;
  rawH: number;
  inkCount: number;
} {
  const grid = new Uint8Array(GRID_N * GRID_N);
  if (!segs.length) return { grid, rawW: 0, rawH: 0, inkCount: 0 };

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x1, y1, x2, y2] of segs) {
    if (x1 < minX) minX = x1;
    if (x2 < minX) minX = x2;
    if (x1 > maxX) maxX = x1;
    if (x2 > maxX) maxX = x2;
    if (y1 < minY) minY = y1;
    if (y2 < minY) minY = y2;
    if (y1 > maxY) maxY = y1;
    if (y2 > maxY) maxY = y2;
  }

  const rawW = maxX - minX;
  const rawH = maxY - minY;
  const maxDim = Math.max(rawW, rawH, 1e-4);
  const scale = GRID_SPAN / maxDim;
  const offX = (GRID_N - 1 - rawW * scale) / 2;
  const offY = (GRID_N - 1 - rawH * scale) / 2;
  const rad = 0.72;

  for (const [x1, y1, x2, y2] of segs) {
    const gx1 = (x1 - minX) * scale + offX;
    const gy1 = (y1 - minY) * scale + offY;
    const gx2 = (x2 - minX) * scale + offX;
    const gy2 = (y2 - minY) * scale + offY;
    const bx0 = Math.max(0, Math.floor(Math.min(gx1, gx2) - rad - 1));
    const bx1 = Math.min(GRID_N - 1, Math.ceil(Math.max(gx1, gx2) + rad + 1));
    const by0 = Math.max(0, Math.floor(Math.min(gy1, gy2) - rad - 1));
    const by1 = Math.min(GRID_N - 1, Math.ceil(Math.max(gy1, gy2) + rad + 1));
    const dx = gx2 - gx1;
    const dy = gy2 - gy1;
    const lenSq = dx * dx + dy * dy;

    for (let y = by0; y <= by1; y++) {
      for (let x = bx0; x <= bx1; x++) {
        const t =
          lenSq > 1e-6 ? Math.max(0, Math.min(1, ((x - gx1) * dx + (y - gy1) * dy) / lenSq)) : 0;
        const dist = Math.hypot(x - (gx1 + t * dx), y - (gy1 + t * dy));
        if (dist <= rad) {
          grid[y * GRID_N + x] = 1;
        }
      }
    }
  }

  let inkCount = 0;
  for (let i = 0; i < grid.length; i++) inkCount += grid[i];
  return { grid, rawW, rawH, inkCount };
}

/**
 * Normalizes an arbitrary binary bitmap (1 = dark ink, 0 = white) into a centered,
 * aspect-ratio-preserving 24x24 binary grid with thin-stroke preservation.
 */
export function normalizeBitmapToGrid24(
  bitmap: Uint8Array,
  width: number,
  height: number,
): { grid: Uint8Array; rawW: number; rawH: number; inkCount: number } {
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (bitmap[y * width + x]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  const grid = new Uint8Array(GRID_N * GRID_N);
  if (maxX < minX || maxY < minY) {
    return { grid, rawW: 0, rawH: 0, inkCount: 0 };
  }

  const rawW = maxX - minX + 1;
  const rawH = maxY - minY + 1;
  const maxDim = Math.max(rawW, rawH, 1);
  const scale = GRID_SPAN / maxDim;
  const offX = (GRID_N - 1 - (rawW - 1) * scale) / 2;
  const offY = (GRID_N - 1 - (rawH - 1) * scale) / 2;

  // Map every dark pixel (for downscaling) AND nearest-sample (for upscaling)
  if (scale <= 1) {
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        if (!bitmap[y * width + x]) continue;
        const gx = Math.max(0, Math.min(GRID_N - 1, Math.round((x - minX) * scale + offX)));
        const gy = Math.max(0, Math.min(GRID_N - 1, Math.round((y - minY) * scale + offY)));
        grid[gy * GRID_N + gx] = 1;
      }
    }
  } else {
    for (let gy = 0; gy < GRID_N; gy++) {
      const sy = (gy - offY) / scale + minY;
      const iy = Math.round(sy);
      if (iy < minY || iy > maxY) continue;
      for (let gx = 0; gx < GRID_N; gx++) {
        const sx = (gx - offX) / scale + minX;
        const ix = Math.round(sx);
        if (ix < minX || ix > maxX) continue;
        if (bitmap[iy * width + ix]) {
          grid[gy * GRID_N + gx] = 1;
        }
      }
    }
  }

  let inkCount = 0;
  for (let i = 0; i < grid.length; i++) inkCount += grid[i];
  return { grid, rawW, rawH, inkCount };
}

/**
 * 2-pass Chamfer 3-4 distance transform on a 24x24 binary grid.
 */
function computeDistanceTransform24(grid: Uint8Array): Float32Array {
  const INF = 1e4;
  const dt = new Float32Array(GRID_N * GRID_N);
  for (let i = 0; i < dt.length; i++) {
    dt[i] = grid[i] ? 0 : INF;
  }

  const DIAG = 1.4142;
  // Forward pass
  for (let y = 0; y < GRID_N; y++) {
    for (let x = 0; x < GRID_N; x++) {
      const idx = y * GRID_N + x;
      let v = dt[idx];
      if (v === 0) continue;
      if (x > 0) v = Math.min(v, dt[idx - 1] + 1);
      if (y > 0) {
        v = Math.min(v, dt[idx - GRID_N] + 1);
        if (x > 0) v = Math.min(v, dt[idx - GRID_N - 1] + DIAG);
        if (x < GRID_N - 1) v = Math.min(v, dt[idx - GRID_N + 1] + DIAG);
      }
      dt[idx] = v;
    }
  }

  // Backward pass
  for (let y = GRID_N - 1; y >= 0; y--) {
    for (let x = GRID_N - 1; x >= 0; x--) {
      const idx = y * GRID_N + x;
      let v = dt[idx];
      if (v === 0) continue;
      if (x < GRID_N - 1) v = Math.min(v, dt[idx + 1] + 1);
      if (y < GRID_N - 1) {
        v = Math.min(v, dt[idx + GRID_N] + 1);
        if (x > 0) v = Math.min(v, dt[idx + GRID_N - 1] + DIAG);
        if (x < GRID_N - 1) v = Math.min(v, dt[idx + GRID_N + 1] + DIAG);
      }
      dt[idx] = v;
    }
  }

  return dt;
}

function getSymbolTemplates(): TemplateEntry[] {
  if (cachedTemplates) return cachedTemplates;

  const defs: Array<{ symbol: GdtSymbolChar; segs: SimpleSegment[] }> = [
    // 1. 直线度 ⏤
    { symbol: '⏤', segs: [[-1, 0, 1, 0]] },

    // 2. 平面度 ⏥ (parallelogram variants)
    {
      symbol: '⏥',
      segs: [
        [-1, 0.45, 0.42, 0.45],
        [0.42, 0.45, 1, -0.45],
        [1, -0.45, -0.42, -0.45],
        [-0.42, -0.45, -1, 0.45],
      ],
    },
    {
      symbol: '⏥',
      segs: [
        [-0.9, 0.55, 0.35, 0.55],
        [0.35, 0.55, 0.9, -0.55],
        [0.9, -0.55, -0.35, -0.55],
        [-0.35, -0.55, -0.9, 0.55],
      ],
    },
    {
      symbol: '⏥',
      segs: [
        [-1, 0.34, 0.56, 0.34],
        [0.56, 0.34, 1, -0.34],
        [1, -0.34, -0.56, -0.34],
        [-0.56, -0.34, -1, 0.34],
      ],
    },

    // 3. 圆度 ○
    { symbol: '○', segs: makeCircleSegs(0, 0, 0.95) },

    // 4. 圆柱度 ⌭ (circle flanked by two parallel slanted lines)
    {
      symbol: '⌭',
      segs: [
        ...makeCircleSegs(0, 0, 0.54),
        [-0.98, 0.85, -0.32, -0.85],
        [0.32, 0.85, 0.98, -0.85],
      ],
    },
    {
      symbol: '⌭',
      segs: [
        ...makeCircleSegs(0, 0, 0.48),
        [-1.0, 0.72, -0.22, -0.72],
        [0.22, 0.72, 1.0, -0.72],
      ],
    },
    {
      symbol: '⌭',
      segs: [
        ...makeCircleSegs(0, 0, 0.56),
        [-0.84, 0.9, -0.44, -0.9],
        [0.44, 0.9, 0.84, -0.9],
      ],
    },

    // 5. 垂直度 ⊥
    {
      symbol: '⊥',
      segs: [
        [-0.9, 0.88, 0.9, 0.88],
        [0, 0.88, 0, -0.88],
      ],
    },
    {
      symbol: '⊥',
      segs: [
        [-0.95, 0.68, 0.95, 0.68],
        [0, 0.68, 0, -0.68],
      ],
    },

    // 6. 平行度 ∥ (both slanted // and vertical || CAD styles!)
    {
      symbol: '∥',
      segs: [
        [-0.56, 0.9, -0.06, -0.9],
        [0.06, 0.9, 0.56, -0.9],
      ],
    },
    {
      symbol: '∥',
      segs: [
        [-0.78, 0.85, -0.08, -0.85],
        [0.08, 0.85, 0.78, -0.85],
      ],
    },
    {
      symbol: '∥',
      segs: [
        [-0.28, 0.92, -0.28, -0.92],
        [0.28, 0.92, 0.28, -0.92],
      ],
    },
    {
      symbol: '∥',
      segs: [
        [-0.45, 0.92, -0.45, -0.92],
        [0.45, 0.92, 0.45, -0.92],
      ],
    },

    // 7. 倾斜度 ∠
    {
      symbol: '∠',
      segs: [
        [-0.9, 0.78, 0.9, 0.78],
        [-0.9, 0.78, 0.68, -0.78],
      ],
    },
    {
      symbol: '∠',
      segs: [
        [-0.95, 0.6, 0.95, 0.6],
        [-0.95, 0.6, 0.82, -0.6],
      ],
    },
    {
      symbol: '∠',
      segs: [
        [-0.85, 0.88, 0.85, 0.88],
        [-0.85, 0.88, 0.35, -0.88],
      ],
    },

    // 8. 位置度 ⌖
    {
      symbol: '⌖',
      segs: [
        ...makeCircleSegs(0, 0, 0.56),
        [-0.95, 0, 0.95, 0],
        [0, -0.95, 0, 0.95],
      ],
    },
    {
      symbol: '⌖',
      segs: [
        ...makeCircleSegs(0, 0, 0.7),
        [-0.95, 0, 0.95, 0],
        [0, -0.95, 0, 0.95],
      ],
    },

    // 9. 同轴度 ◎
    {
      symbol: '◎',
      segs: [...makeCircleSegs(0, 0, 0.95), ...makeCircleSegs(0, 0, 0.5)],
    },
    {
      symbol: '◎',
      segs: [...makeCircleSegs(0, 0, 0.95), ...makeCircleSegs(0, 0, 0.38)],
    },
    {
      symbol: '◎',
      segs: [...makeCircleSegs(0, 0, 0.95), ...makeCircleSegs(0, 0, 0.62)],
    },

    // 10. 对称度 ⌯ (both ISO short-long-short and ≡ equal 3 bars)
    {
      symbol: '⌯',
      segs: [
        [-0.46, -0.6, 0.46, -0.6],
        [-0.95, 0, 0.95, 0],
        [-0.46, 0.6, 0.46, 0.6],
      ],
    },
    {
      symbol: '⌯',
      segs: [
        [-0.5, -0.74, 0.5, -0.74],
        [-0.95, 0, 0.95, 0],
        [-0.5, 0.74, 0.5, 0.74],
      ],
    },
    {
      symbol: '⌯',
      segs: [
        [-0.88, -0.62, 0.88, -0.62],
        [-0.88, 0, 0.88, 0],
        [-0.88, 0.62, 0.88, 0.62],
      ],
    },

    // 11. 圆跳动 ↗ (single slanted arrow)
    {
      symbol: '↗',
      segs: [
        [-0.65, 0.9, 0.58, -0.88],
        [0.58, -0.88, 0.08, -0.6],
        [0.58, -0.88, 0.6, -0.32],
      ],
    },
    {
      symbol: '↗',
      segs: [
        [-0.44, 0.9, 0.42, -0.9],
        [0.42, -0.9, -0.02, -0.5],
        [0.42, -0.9, 0.52, -0.36],
      ],
    },
    {
      symbol: '↗',
      segs: [
        [-0.82, 0.82, 0.78, -0.78],
        [0.78, -0.78, 0.22, -0.62],
        [0.78, -0.78, 0.62, -0.22],
        [0.22, -0.62, 0.62, -0.22],
      ],
    },

    // 12. 全跳动 ⌰ (two parallel slanted arrows connected by bottom baseline)
    {
      symbol: '⌰',
      segs: [
        [-0.95, 0.85, 0.2, 0.85],
        [-0.95, 0.85, -0.15, -0.85],
        [-0.15, -0.85, -0.5, -0.52],
        [-0.15, -0.85, -0.02, -0.38],
        [0.2, 0.85, 0.98, -0.85],
        [0.98, -0.85, 0.6, -0.52],
        [0.98, -0.85, 1.02, -0.38],
      ],
    },
    {
      symbol: '⌰',
      segs: [
        [-0.98, 0.72, 0.16, 0.72],
        [-0.98, 0.72, -0.04, -0.72],
        [-0.04, -0.72, -0.45, -0.48],
        [-0.04, -0.72, 0.04, -0.3],
        [0.16, 0.72, 1.0, -0.72],
        [1.0, -0.72, 0.58, -0.48],
        [1.0, -0.72, 1.02, -0.3],
      ],
    },

    // 13. 线轮廓度 ⌒ (open upper semicircle — NO bottom closing line)
    {
      symbol: '⌒',
      segs: makeArcSegs(0, 0.45, 0.95, Math.PI, 2 * Math.PI, 20),
    },
    {
      symbol: '⌒',
      segs: makeArcSegs(0, 0.3, 0.95, Math.PI * 1.08, Math.PI * 1.92, 18),
    },

    // 14. 面轮廓度 ⌓ (closed upper semicircle — WITH horizontal bottom closing line)
    {
      symbol: '⌓',
      segs: [
        ...makeArcSegs(0, 0.45, 0.95, Math.PI, 2 * Math.PI, 20),
        [-0.95, 0.45, 0.95, 0.45],
      ],
    },
    {
      symbol: '⌓',
      segs: [
        ...makeArcSegs(0, 0.35, 0.92, Math.PI, 2 * Math.PI, 20),
        [-0.92, 0.35, 0.92, 0.35],
      ],
    },
  ];

  cachedTemplates = defs.map(({ symbol, segs }) => {
    const { grid, inkCount } = rasterizeSegmentsToGrid24(segs);
    return { symbol, grid, dt: computeDistanceTransform24(grid), inkCount };
  });
  return cachedTemplates;
}

interface GridFeatures {
  aspectHOverW: number;
  components: number;
  bottomMidFill: number;
  bottomLeftBarFill: number;
  topMidFill: number;
  centerFill: number;
  lrSymmetry: number;
  tbSymmetry: number;
  rot180Symmetry: number;
  bboxX0: number;
  bboxX1: number;
  bboxY0: number;
  bboxY1: number;
}

function analyzeGrid24Features(grid: Uint8Array, rawW: number, rawH: number): GridFeatures {
  let x0 = GRID_N;
  let x1 = -1;
  let y0 = GRID_N;
  let y1 = -1;
  for (let y = 0; y < GRID_N; y++) {
    for (let x = 0; x < GRID_N; x++) {
      if (grid[y * GRID_N + x]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  const gw = Math.max(1, x1 - x0 + 1);
  const gh = Math.max(1, y1 - y0 + 1);
  const aspectHOverW = rawW > 0 && rawH >= 0 ? rawH / Math.max(rawW, 1e-4) : gh / gw;

  // Count 8-connected components
  const visited = new Uint8Array(GRID_N * GRID_N);
  const qx = new Int32Array(GRID_N * GRID_N);
  const qy = new Int32Array(GRID_N * GRID_N);
  let components = 0;
  for (let y = 0; y < GRID_N; y++) {
    for (let x = 0; x < GRID_N; x++) {
      const idx = y * GRID_N + x;
      if (!grid[idx] || visited[idx]) continue;
      components++;
      let head = 0;
      let tail = 0;
      visited[idx] = 1;
      qx[tail] = x;
      qy[tail] = y;
      tail++;
      while (head < tail) {
        const cx = qx[head];
        const cy = qy[head];
        head++;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = cy + dy;
          if (ny < 0 || ny >= GRID_N) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = cx + dx;
            if (nx < 0 || nx >= GRID_N) continue;
            const nidx = ny * GRID_N + nx;
            if (grid[nidx] && !visited[nidx]) {
              visited[nidx] = 1;
              qx[tail] = nx;
              qy[tail] = ny;
              tail++;
            }
          }
        }
      }
    }
  }

  // Bottom middle horizontal bar fill (crucial discriminator for ⌒ vs ⌓, ↗ vs ∠/⌰)
  const midXStart = Math.round(x0 + gw * 0.28);
  const midXEnd = Math.round(x0 + gw * 0.72);
  const botYStart = Math.max(y0, y1 - Math.max(1, Math.round(gh * 0.16)));
  const topYEnd = Math.min(y1, y0 + Math.max(1, Math.round(gh * 0.16)));
  let botColsHit = 0;
  let topColsHit = 0;
  let midColsTotal = 0;
  for (let x = midXStart; x <= midXEnd; x++) {
    midColsTotal++;
    let hitBot = false;
    for (let y = botYStart; y <= y1; y++) {
      if (grid[y * GRID_N + x]) {
        hitBot = true;
        break;
      }
    }
    if (hitBot) botColsHit++;
    let hitTop = false;
    for (let y = y0; y <= topYEnd; y++) {
      if (grid[y * GRID_N + x]) {
        hitTop = true;
        break;
      }
    }
    if (hitTop) topColsHit++;
  }
  const bottomMidFill = midColsTotal > 0 ? botColsHit / midColsTotal : 0;
  const topMidFill = midColsTotal > 0 ? topColsHit / midColsTotal : 0;

  // Bottom-left-to-center baseline fill (x in [0.18..0.55], bottom 2 rows):
  // 100% solid on ⌰ (total runout), ∠, ⊥, ⏥, ⌓; 0% on ⌭ (cylindricity), ↗, ∥, ⌒!
  const blXStart = Math.round(x0 + gw * 0.18);
  const blXEnd = Math.round(x0 + gw * 0.55);
  const blYStart = Math.max(y0, y1 - 1);
  let blHit = 0;
  let blTotal = 0;
  for (let x = blXStart; x <= blXEnd; x++) {
    blTotal++;
    let hit = false;
    for (let y = blYStart; y <= y1; y++) {
      if (grid[y * GRID_N + x]) {
        hit = true;
        break;
      }
    }
    if (hit) blHit++;
  }
  const bottomLeftBarFill = blTotal > 0 ? blHit / blTotal : 0;

  // True central core ink density (3x3 core around center: hollow on ○/◎/⌭/⏥/⌒/⌓, solid on ⌖/⌯/⊥/↗/⏤)
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const cRadX = Math.max(0.8, Math.min(1.5, gw * 0.085));
  const cRadY = Math.max(0.8, Math.min(1.5, gh * 0.085));
  let cTotal = 0;
  let cInk = 0;
  for (let y = Math.round(cy - cRadY); y <= Math.round(cy + cRadY); y++) {
    if (y < 0 || y >= GRID_N) continue;
    for (let x = Math.round(cx - cRadX); x <= Math.round(cx + cRadX); x++) {
      if (x < 0 || x >= GRID_N) continue;
      cTotal++;
      if (grid[y * GRID_N + x]) cInk++;
    }
  }
  const centerFill = cTotal > 0 ? cInk / cTotal : 0;

  // Left-right, top-bottom & 180° point-symmetry overlap (with 1px tolerance)
  let ink = 0;
  let lrMatch = 0;
  let tbMatch = 0;
  let rot180Match = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (!grid[y * GRID_N + x]) continue;
      ink++;
      const mx = x0 + x1 - x;
      const my = y0 + y1 - y;
      let hitLr = false;
      for (let d = -1; d <= 1 && !hitLr; d++) {
        const tx = mx + d;
        if (tx >= 0 && tx < GRID_N && grid[y * GRID_N + tx]) hitLr = true;
      }
      if (hitLr) lrMatch++;
      let hitTb = false;
      for (let d = -1; d <= 1 && !hitTb; d++) {
        const ty = my + d;
        if (ty >= 0 && ty < GRID_N && grid[ty * GRID_N + x]) hitTb = true;
      }
      if (hitTb) tbMatch++;
      let hitRot = false;
      for (const [dx, dy] of [
        [0, 0],
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const tx = mx + dx;
        const ty = my + dy;
        if (tx >= 0 && tx < GRID_N && ty >= 0 && ty < GRID_N && grid[ty * GRID_N + tx]) {
          hitRot = true;
          break;
        }
      }
      if (hitRot) rot180Match++;
    }
  }
  const lrSymmetry = ink > 0 ? lrMatch / ink : 0;
  const tbSymmetry = ink > 0 ? tbMatch / ink : 0;
  const rot180Symmetry = ink > 0 ? rot180Match / ink : 0;

  return {
    aspectHOverW,
    components,
    bottomMidFill,
    bottomLeftBarFill,
    topMidFill,
    centerFill,
    lrSymmetry,
    tbSymmetry,
    rot180Symmetry,
    bboxX0: x0,
    bboxX1: x1,
    bboxY0: y0,
    bboxY1: y1,
  };
}

/**
 * Classifies a 24x24 normalized binary grid into one of the 14 canonical GD&T special symbols
 * using symmetric Chamfer distance combined with structural geometric disambiguators.
 */
export function classifyGdtSymbolFromGrid24(
  grid: Uint8Array,
  rawW: number,
  rawH: number,
  inkCount: number,
): GdtSymbolClassification | null {
  if (inkCount < 6) return null;

  const feats = analyzeGrid24Features(grid, rawW, rawH);

  // Fast unmistakable check for Straightness ⏤ (flat single horizontal line)
  if (feats.aspectHOverW < 0.22 && feats.components === 1) {
    return { symbol: '⏤', confidence: 0.98, score: 0.05 };
  }

  const inputDt = computeDistanceTransform24(grid);
  const templates = getSymbolTemplates();

  const bestBySymbol = new Map<GdtSymbolChar, number>();

  for (const tpl of templates) {
    let sumInToTpl = 0;
    for (let i = 0; i < grid.length; i++) {
      if (grid[i]) sumInToTpl += tpl.dt[i];
    }
    let sumTplToIn = 0;
    for (let i = 0; i < tpl.grid.length; i++) {
      if (tpl.grid[i]) sumTplToIn += inputDt[i];
    }
    const dIn = sumInToTpl / Math.max(1, inkCount);
    const dTpl = sumTplToIn / Math.max(1, tpl.inkCount);
    let score = 0.5 * (dIn + dTpl);

    // Structural disambiguation bonuses / penalties (keeps close pairs 100% separated)
    switch (tpl.symbol) {
      case '⏤':
        if (feats.aspectHOverW >= 0.3) score += 2.5;
        break;
      case '⌒':
        // Line profile MUST be open at bottom center
        if (feats.bottomMidFill >= 0.45) score += 1.65;
        else if (feats.bottomMidFill <= 0.12 && feats.topMidFill >= 0.55) score -= 0.25;
        if (feats.centerFill > 0.2) score += 0.9;
        break;
      case '⌓':
        // Surface profile MUST have closed bottom bar
        if (feats.bottomMidFill <= 0.22) score += 1.65;
        else if (feats.bottomMidFill >= 0.6 && feats.topMidFill >= 0.55) score -= 0.25;
        if (feats.centerFill > 0.25) score += 0.9;
        break;
      case '○':
        if (feats.centerFill > 0.16) score += 1.4;
        if (feats.components >= 2) score += 1.0;
        if (feats.aspectHOverW < 0.72 || feats.aspectHOverW > 1.35) score += 0.8;
        break;
      case '◎':
        if (feats.components === 2 && feats.lrSymmetry > 0.75 && feats.tbSymmetry > 0.75) {
          score -= 0.35;
        }
        if (feats.components === 1 && feats.centerFill < 0.05) score += 0.8;
        if (feats.aspectHOverW < 0.72 || feats.aspectHOverW > 1.35) score += 0.8;
        break;
      case '⌖':
        if (feats.centerFill < 0.22) score += 1.65;
        if (feats.components >= 2) score += 1.4;
        if (feats.aspectHOverW < 0.78 || feats.aspectHOverW > 1.28) score += 0.75;
        if (feats.lrSymmetry < 0.68 || feats.tbSymmetry < 0.68) score += 1.25;
        if (feats.bottomLeftBarFill >= 0.72) score += 1.1;
        if (
          feats.components === 1 &&
          feats.centerFill >= 0.22 &&
          feats.lrSymmetry > 0.78 &&
          feats.tbSymmetry > 0.78
        ) {
          score -= 0.25;
        }
        break;
      case '⌭':
        if (feats.centerFill > 0.18) score += 1.2;
        if (feats.aspectHOverW > 1.35) score += 1.45;
        if (feats.bottomLeftBarFill >= 0.7) score += 1.35;
        else if (
          feats.aspectHOverW <= 1.25 &&
          feats.bottomLeftBarFill <= 0.2 &&
          feats.rot180Symmetry >= 0.72
        ) {
          score -= 0.35;
        }
        if (feats.rot180Symmetry < 0.5) score += 0.85;
        if (feats.components >= 2 && feats.aspectHOverW < 1.15) score -= 0.18;
        break;
      case '∥':
        if (feats.components === 2 && feats.bottomMidFill < 0.2) score -= 0.35;
        if (feats.components === 2 && feats.aspectHOverW >= 1.35 && feats.lrSymmetry >= 0.8) {
          score -= 0.35;
        }
        if (feats.rot180Symmetry >= 0.75) score -= 0.18;
        if (feats.components === 1) score += 1.1;
        if (feats.bottomMidFill > 0.5 || feats.bottomLeftBarFill >= 0.75) score += 1.2;
        break;
      case '⌯':
        if (feats.components === 3 && feats.lrSymmetry > 0.75) score -= 0.45;
        if (feats.components === 1) score += 1.3;
        break;
      case '⊥':
        if (feats.bottomMidFill < 0.45) score += 1.2;
        if (feats.lrSymmetry < 0.65) score += 0.9;
        if (feats.rot180Symmetry > 0.82) score += 0.7;
        if (feats.components >= 2) score += 0.6;
        break;
      case '∠':
        if (feats.bottomMidFill < 0.45) score += 1.2;
        if (feats.lrSymmetry > 0.85) score += 0.9;
        if (feats.rot180Symmetry > 0.82) score += 0.8;
        if (feats.components >= 2) score += 0.7;
        break;
      case '⏥':
        if (feats.centerFill > 0.18) score += 1.1;
        if (feats.bottomMidFill < 0.4) score += 0.9;
        if (feats.rot180Symmetry >= 0.75) score -= 0.25;
        if (feats.components >= 2) score += 0.9;
        if (feats.lrSymmetry > 0.9) score += 0.7;
        break;
      case '↗':
        if (feats.bottomMidFill > 0.45 || feats.bottomLeftBarFill >= 0.7) score += 1.15;
        if (feats.rot180Symmetry > 0.85) score += 0.6;
        if (feats.components >= 3) score += 0.8;
        break;
      case '⌰':
        if (feats.bottomLeftBarFill < 0.45) score += 1.35;
        else if (feats.bottomLeftBarFill >= 0.75) score -= 0.25;
        if (feats.rot180Symmetry > 0.8) score += 0.9;
        if (feats.lrSymmetry > 0.88) score += 0.7;
        break;
    }

    const prev = bestBySymbol.get(tpl.symbol);
    if (prev === undefined || score < prev) {
      bestBySymbol.set(tpl.symbol, score);
    }
  }

  let bestSym: GdtSymbolChar = '⏥';
  let bestScore = Infinity;
  let secondScore = Infinity;
  for (const [sym, sc] of bestBySymbol.entries()) {
    if (sc < bestScore) {
      secondScore = bestScore;
      bestScore = sc;
      bestSym = sym;
    } else if (sc < secondScore) {
      secondScore = sc;
    }
  }

  // Reject clear garbage/non-GD&T ink blobs
  if (bestScore > 2.35) return null;

  const margin = Math.max(0, secondScore - bestScore);
  const confidence = Math.max(
    0.35,
    Math.min(0.99, 1 - bestScore / 3.0 + Math.min(0.18, margin * 0.25)),
  );
  return { symbol: bestSym, confidence, score: bestScore };
}

/**
 * Classifies vector strokes extracted from Compartment 0 of a GD&T feature control frame
 * into one of the 14 canonical GD&T special symbols.
 */
export function classifyGdtSymbolFromStrokes(
  segs: readonly SimpleSegment[],
  orientation: 0 | 270 = 0,
): GdtSymbolClassification | null {
  if (!segs.length) return null;

  // Rotate vertical 270° (bottom-to-top) symbol strokes 90° CW into upright orientation
  const upright: SimpleSegment[] =
    orientation === 270
      ? segs.map(([x1, y1, x2, y2]) => [-y1, x1, -y2, x2])
      : [...segs];

  const { grid, rawW, rawH, inkCount } = rasterizeSegmentsToGrid24(upright);
  return classifyGdtSymbolFromGrid24(grid, rawW, rawH, inkCount);
}

/**
 * Classifies a binary pixel bitmap cropped from Compartment 0 of a raster/scanned GD&T frame
 * into one of the 14 canonical GD&T special symbols.
 */
export function classifyGdtSymbolFromBinaryBitmap(
  bitmap: Uint8Array,
  width: number,
  height: number,
): GdtSymbolClassification | null {
  const { grid, rawW, rawH, inkCount } = normalizeBitmapToGrid24(bitmap, width, height);
  return classifyGdtSymbolFromGrid24(grid, rawW, rawH, inkCount);
}

// ============================================================================
// Diameter 'Ø' Geometric & Pixel Verifier (Normal Dimension Optimization)
// ============================================================================

/**
 * Checks whether a set of upright vector strokes forms a CAD diameter symbol 'Ø'
 * (a circular/oval loop crossed diagonally by a single slash passing near its center).
 * Distinct from '0' (no slash), '8' (no diagonal protrusion), '⌖' (H+V crosshairs), and '⌭' (2 flanking slashes).
 */
export function isVectorGlyphDiameterSymbol(
  segs: readonly SimpleSegment[],
  orientation: 0 | 270 = 0,
): boolean {
  if (segs.length < 5) return false;
  const upright: SimpleSegment[] =
    orientation === 270
      ? segs.map(([x1, y1, x2, y2]) => [-y1, x1, -y2, x2])
      : [...segs];

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x1, y1, x2, y2] of upright) {
    if (x1 < minX) minX = x1;
    if (x2 < minX) minX = x2;
    if (x1 > maxX) maxX = x1;
    if (x2 > maxX) maxX = x2;
    if (y1 < minY) minY = y1;
    if (y2 < minY) minY = y2;
    if (y1 > maxY) maxY = y1;
    if (y2 > maxY) maxY = y2;
  }
  const w = maxX - minX;
  const h = maxY - minY;
  if (w < 1.8 || h < 2.2) return false;
  const aspect = w / h;
  if (aspect < 0.45 || aspect > 1.35) return false;

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const diagLen = Math.hypot(w, h);

  // Look for a long diagonal slash segment passing near center (bottom-left to top-right: dx*dy < 0)
  let slashCount = 0;
  let hasHorizontalThroughCenter = false;
  let hasVerticalThroughCenter = false;
  let nonSlashSegs = 0;

  for (const [x1, y1, x2, y2] of upright) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 0.05) continue;

    // Distance from center to segment
    const t = Math.max(0, Math.min(1, ((cx - x1) * dx + (cy - y1) * dy) / (len * len)));
    const distToCenter = Math.hypot(cx - (x1 + t * dx), cy - (y1 + t * dy));

    if (len >= Math.min(w, h) * 0.72 && distToCenter <= Math.min(w, h) * 0.24) {
      const angDeg = (Math.atan2(Math.abs(dy), Math.abs(dx)) * 180) / Math.PI;
      if (angDeg >= 36 && angDeg <= 82 && dx * dy <= 0) {
        slashCount++;
        continue;
      }
      if (angDeg < 15 && len >= w * 0.7) hasHorizontalThroughCenter = true;
      if (angDeg > 75 && len >= h * 0.7) hasVerticalThroughCenter = true;
    }
    nonSlashSegs++;
  }

  // Must have a diagonal slash (1 or 2 collinear halves) and a loop of >= 4 other segments,
  // and must NOT be a crosshair '⌖'
  if (slashCount < 1 || slashCount > 2 || nonSlashSegs < 4) return false;
  if (hasHorizontalThroughCenter && hasVerticalThroughCenter) return false;

  // Verify remaining non-slash strokes surround the center (cover all 4 quadrants around cx, cy)
  let qTL = false;
  let qTR = false;
  let qBL = false;
  let qBR = false;
  for (const [x1, y1, x2, y2] of upright) {
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len >= diagLen * 0.62) continue; // skip slash itself
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    if (mx < cx && my < cy) qTL = true;
    if (mx > cx && my < cy) qTR = true;
    if (mx < cx && my > cy) qBL = true;
    if (mx > cx && my > cy) qBR = true;
  }

  return qTL && qTR && qBL && qBR;
}

/**
 * Checks whether a small upright raster glyph crop (binary 1 = ink) matches a diameter 'Ø' symbol
 * (vs a plain '0' or 'O' without a diagonal slash through the center).
 * Used to rescue PP-OCRv4 misreads like "026" -> "Ø26" or "00.2" -> "Ø0.2" since 'Ø' is absent from ppocr_keys_v1.txt.
 */
export function isRasterGlyphDiameterSymbol(
  bitmap: Uint8Array,
  width: number,
  height: number,
): boolean {
  const { grid, rawW, rawH, inkCount } = normalizeBitmapToGrid24(bitmap, width, height);
  if (inkCount < 16 || rawW < 4 || rawH < 5) return false;
  const aspect = rawW / rawH;
  if (aspect < 0.45 || aspect > 1.35) return false;

  const feats = analyzeGrid24Features(grid, rawW, rawH);
  // Plain '0' / 'O' has an empty center; 'Ø' has the diagonal slash passing right through the center!
  if (feats.centerFill < 0.14) return false;

  // Compare against 'Ø' template vs '0' and '8' templates via Chamfer distance
  const diamSegs: SimpleSegment[] = [
    ...makeCircleSegs(0, 0, 0.7),
    [-0.55, 0.95, 0.55, -0.95],
  ];
  const zeroSegs: SimpleSegment[] = makeCircleSegs(0, 0, 0.72).map(([x1, y1, x2, y2]) => [
    x1 * 0.72,
    y1,
    x2 * 0.72,
    y2,
  ]);
  const eightSegs: SimpleSegment[] = [
    ...makeCircleSegs(0, -0.45, 0.44),
    ...makeCircleSegs(0, 0.45, 0.48),
  ];

  const inputDt = computeDistanceTransform24(grid);
  const chamfer = (segs: SimpleSegment[]) => {
    const t = rasterizeSegmentsToGrid24(segs);
    const tDt = computeDistanceTransform24(t.grid);
    let a = 0;
    for (let i = 0; i < grid.length; i++) if (grid[i]) a += tDt[i];
    let b = 0;
    for (let i = 0; i < t.grid.length; i++) if (t.grid[i]) b += inputDt[i];
    return 0.5 * (a / Math.max(1, inkCount) + b / Math.max(1, t.inkCount));
  };

  const dDiam = chamfer(diamSegs);
  const dZero = chamfer(zeroSegs);
  const dEight = chamfer(eightSegs);

  // Also check diagonal slash continuity from bottom-left to top-right vs opposite diagonal
  const { bboxX0: x0, bboxX1: x1, bboxY0: y0, bboxY1: y1 } = feats;
  const gw = Math.max(1, x1 - x0);
  const gh = Math.max(1, y1 - y0);
  let slashHits = 0;
  let antiHits = 0;
  const samples = 9;
  for (let s = 1; s < samples; s++) {
    const f = s / samples;
    const sx = Math.round(x0 + gw * (0.2 + 0.6 * f));
    const sy = Math.round(y1 - gh * (0.12 + 0.76 * f));
    const ax = Math.round(x0 + gw * (0.2 + 0.6 * f));
    const ay = Math.round(y0 + gh * (0.12 + 0.76 * f));
    let hitS = false;
    let hitA = false;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const tx = sx + dx;
        const ty = sy + dy;
        if (tx >= 0 && tx < GRID_N && ty >= 0 && ty < GRID_N && grid[ty * GRID_N + tx]) {
          hitS = true;
        }
        const tx2 = ax + dx;
        const ty2 = ay + dy;
        if (tx2 >= 0 && tx2 < GRID_N && ty2 >= 0 && ty2 < GRID_N && grid[ty2 * GRID_N + tx2]) {
          hitA = true;
        }
      }
    }
    if (hitS) slashHits++;
    if (hitA) antiHits++;
  }

  return dDiam < 1.35 && dDiam + 0.12 < dZero && dDiam + 0.08 < dEight && slashHits >= 6 && slashHits > antiHits;
}

// ============================================================================
// Key-Characteristic Triangle ('▽' SC / '▼' CC) Vector & Raster Classifiers
// ============================================================================

/**
 * Classifies upright-normalized vector strokes as a key-characteristic inverted triangle
 * ('▽' hollow SC or '▼' solid filled CC), strictly rejecting elongated CAD dimension arrowheads
 * and upward-pointing triangles.
 */
export function classifyVectorGlyphKeyTriangle(
  segs: readonly SimpleSegment[],
  isFilled: boolean,
  orientation: 0 | 90 | 180 | 270 = 0,
): '▽' | '▼' | null {
  if (segs.length < 3 || segs.length > 10) return null;

  const upright: SimpleSegment[] = segs.map(([x1, y1, x2, y2]) => {
    if (orientation === 270) return [-y1, x1, -y2, x2];
    if (orientation === 90) return [y1, -x1, y2, -x2];
    if (orientation === 180) return [-x1, -y1, -x2, -y2];
    return [x1, y1, x2, y2];
  });

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x1, y1, x2, y2] of upright) {
    if (x1 < minX) minX = x1;
    if (x2 < minX) minX = x2;
    if (x1 > maxX) maxX = x1;
    if (x2 > maxX) maxX = x2;
    if (y1 < minY) minY = y1;
    if (y2 < minY) minY = y2;
    if (y1 > maxY) maxY = y1;
    if (y2 > maxY) maxY = y2;
  }
  const w = maxX - minX;
  const h = maxY - minY;
  if (w < 1.8 || h < 1.8) return null;
  // Strictly distinguish equilateral/isosceles ▽/▼ (~0.75..1.45) from elongated CAD arrowheads (>=2.2)
  const aspect = w / h;
  if (aspect < 0.58 || aspect > 1.72) return null;

  // Deduplicate segment endpoints into corner vertices
  const mergeTol = Math.max(0.32, Math.min(w, h) * 0.14);
  const pts: Array<{ x: number; y: number }> = [];
  const addPt = (px: number, py: number) => {
    for (const existing of pts) {
      if (Math.hypot(existing.x - px, existing.y - py) <= mergeTol) return;
    }
    pts.push({ x: px, y: py });
  };
  for (const [x1, y1, x2, y2] of upright) {
    addPt(x1, y1);
    addPt(x2, y2);
  }
  if (pts.length !== 3) return null;

  // Sort by y ascending (smaller y = visual top in upright viewport coords)
  pts.sort((a, b) => a.y - b.y);
  const [topA, topB, apex] = pts;

  // Top edge must be horizontal & span almost the full width
  if (Math.abs(topA.y - minY) > h * 0.16 || Math.abs(topB.y - minY) > h * 0.16) return null;
  if (Math.abs(topA.y - topB.y) > h * 0.16) return null;
  if (Math.abs(topA.x - topB.x) < w * 0.78) return null;

  // Bottom apex must sit at maxY and centered horizontally between topA & topB
  if (Math.abs(apex.y - maxY) > h * 0.16) return null;
  const topMidX = (topA.x + topB.x) / 2;
  if (Math.abs(apex.x - topMidX) > w * 0.22) return null;

  // Verify the 3 sides actually exist among segments (closed triangle perimeter)
  const corners = [topA, topB, apex];
  const hasEdge = (ci: number, cj: number) =>
    upright.some(([x1, y1, x2, y2]) => {
      const a = corners[ci];
      const b = corners[cj];
      const direct = Math.hypot(x1 - a.x, y1 - a.y) <= mergeTol * 1.2 && Math.hypot(x2 - b.x, y2 - b.y) <= mergeTol * 1.2;
      const rev = Math.hypot(x1 - b.x, y1 - b.y) <= mergeTol * 1.2 && Math.hypot(x2 - a.x, y2 - a.y) <= mergeTol * 1.2;
      return direct || rev;
    });

  if (!hasEdge(0, 1) || !hasEdge(0, 2) || !hasEdge(1, 2)) return null;
  return isFilled ? '▼' : '▽';
}

/**
 * Classifies a tight binary raster glyph crop (1 = dark ink) as a key-characteristic downward triangle
 * ('▽' hollow or '▼' solid filled). Strictly requires a closed horizontal top edge (distinguishing '▽'
 * from the open-top letter 'V') and monotonic tapering to a bottom-center apex.
 */
export function classifyRasterGlyphKeyTriangle(
  bitmap: Uint8Array,
  width: number,
  height: number,
): '▽' | '▼' | null {
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    const off = y * width;
    for (let x = 0; x < width; x++) {
      if (bitmap[off + x]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  const rw = maxX - minX + 1;
  const rh = maxY - minY + 1;
  if (rw < 5 || rh < 5) return null;
  const aspect = rw / rh;
  if (aspect < 0.58 || aspect > 1.7) return null;

  // 1. Top edge must have a closed horizontal bar across the middle 55% (rejects open-top 'V' / 'Y'!)
  const topBandEnd = Math.min(maxY, minY + Math.max(1, Math.round(rh * 0.2)));
  const topMidStart = Math.round(minX + rw * 0.22);
  const topMidEnd = Math.round(minX + rw * 0.78);
  let topMidColsHit = 0;
  let topMidColsTotal = 0;
  for (let x = topMidStart; x <= topMidEnd; x++) {
    topMidColsTotal++;
    let hit = false;
    for (let y = minY; y <= topBandEnd; y++) {
      if (bitmap[y * width + x]) {
        hit = true;
        break;
      }
    }
    if (hit) topMidColsHit++;
  }
  if (topMidColsTotal === 0 || topMidColsHit / topMidColsTotal < 0.78) return null;

  // 2. Measure horizontal span at upper (15%), middle (50%), and bottom (88%) bands
  const bandSpan = (frac0: number, frac1: number) => {
    const yA = Math.max(minY, Math.min(maxY, Math.round(minY + rh * frac0)));
    const yB = Math.max(yA, Math.min(maxY, Math.round(minY + rh * frac1)));
    let lx = width;
    let rx = -1;
    for (let y = yA; y <= yB; y++) {
      const off = y * width;
      for (let x = minX; x <= maxX; x++) {
        if (bitmap[off + x]) {
          if (x < lx) lx = x;
          if (x > rx) rx = x;
        }
      }
    }
    if (rx < lx) return { span: 0, mid: (minX + maxX) / 2 };
    return { span: rx - lx + 1, mid: (lx + rx) / 2 };
  };

  const topSpan = bandSpan(0.0, 0.2);
  const midSpan = bandSpan(0.42, 0.58);
  const botSpan = bandSpan(0.82, 1.0);
  const centerX = (minX + maxX) / 2;

  if (topSpan.span < rw * 0.78) return null;
  if (botSpan.span > rw * 0.38) return null;
  if (Math.abs(botSpan.mid - centerX) > rw * 0.22) return null;
  // Must taper monotonically: wide top -> medium middle -> narrow apex
  if (midSpan.span >= topSpan.span * 0.88 || midSpan.span <= botSpan.span * 1.15) return null;
  if (Math.abs(midSpan.mid - centerX) > rw * 0.2) return null;

  // 3. Distinguish solid filled '▼' vs hollow '▽' by sampling the strict interior of the triangle
  let interiorTotal = 0;
  let interiorDark = 0;
  const intY0 = Math.round(minY + rh * 0.26);
  const intY1 = Math.round(minY + rh * 0.64);
  for (let y = intY0; y <= intY1; y++) {
    const t = (y - minY) / Math.max(1, rh); // 0 at top, 1 at bottom apex
    const halfWidthAtY = (rw * (1 - t)) / 2;
    const innerHalf = halfWidthAtY * 0.52;
    if (innerHalf < 0.8) continue;
    const xStart = Math.max(minX, Math.ceil(centerX - innerHalf));
    const xEnd = Math.min(maxX, Math.floor(centerX + innerHalf));
    for (let x = xStart; x <= xEnd; x++) {
      interiorTotal++;
      if (bitmap[y * width + x]) interiorDark++;
    }
  }

  if (interiorTotal < 4) return '▽';
  const fillRatio = interiorDark / interiorTotal;
  if (fillRatio >= 0.58) return '▼';
  if (fillRatio <= 0.3) return '▽';
  return null;
}
