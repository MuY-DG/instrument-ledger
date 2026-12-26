import type { PDFPageProxy } from 'pdfjs-dist';
import type {
  KeySymbolFilter,
  Marker,
  MarkerDimension,
  MarkerStyle,
  Rect,
  ToleranceStandard,
} from '../types';
import {
  detectLeadingVectorDiameter,
  detectLeadingVectorKeyTriangle,
  detectLeadingVectorSign,
  detectVectorGapSymbol,
  detectWrappingVectorDelimiters,
  extractPageVectorGeometry,
  sampleInkGridDensity,
  type AxisHSegment,
  type AxisVSegment,
  type FrameVectorPrimitive,
  type PageInkGrid,
  type VectorGdtFrame,
} from './gdt-frames';
import {
  canonicalizeGdtSymbol,
  decodeCadGdtFontText,
  isGdtFontName,
  type GdtSymbolChar,
} from './gdt-symbols';
import {
  DIMENSION_SUFFIX_REGEX,
  matchesKeySymbolFilter,
  normalizeAsciiDigits,
  parseDimensionText,
} from './tolerance-rules';
import { sortItemsByReadingOrder } from './renumber';

export interface VectorTextSpan {
  str: string;
  /** Origin on text baseline in viewport scale=1 coordinates */
  ox: number;
  oy: number;
  /** Unit reading direction vector in viewport coords */
  ux: number;
  uy: number;
  /** Unit ascender direction vector (pointing visually "up" from baseline) in viewport coords */
  vx: number;
  vy: number;
  /** Reading angle quantized to 0, 90, 180, 270 degrees (0 = L->R, 270 = B->T vertical) */
  orientation: 0 | 90 | 180 | 270;
  advance: number;
  fontHeight: number;
  fontFamily?: string;
  /** True when span originated from OCR (bbox already includes DBNet unclip margin) */
  fromOcr?: boolean;
  bbox: Rect;
}

export interface LeaderLineSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/**
 * Computes a non-occluding leader line from the outer edge of a balloon circle
 * to the nearest point on the outer boundary of the capture box `bbox`.
 * Because the endpoint never enters the interior of `bbox`, digits are never obscured.
 */
export function computeLeaderLineSegment(
  markerX: number,
  markerY: number,
  markerRadius: number,
  bbox: Rect,
  edgeOffset = 0,
): LeaderLineSegment | null {
  const xMin = bbox.x - edgeOffset;
  const yMin = bbox.y - edgeOffset;
  const xMax = bbox.x + bbox.width + edgeOffset;
  const yMax = bbox.y + bbox.height + edgeOffset;

  // Balloon center already sits inside the capture box -> no leader line needed
  if (markerX >= xMin && markerX <= xMax && markerY >= yMin && markerY <= yMax) {
    return null;
  }

  const ax = Math.max(xMin, Math.min(xMax, markerX));
  const ay = Math.max(yMin, Math.min(yMax, markerY));
  const dx = ax - markerX;
  const dy = ay - markerY;
  const dist = Math.hypot(dx, dy);
  const r = Math.max(0, markerRadius);
  if (dist <= r + 1.5) return null;

  return {
    x1: markerX + (dx / dist) * r,
    y1: markerY + (dy / dist) * r,
    x2: ax,
    y2: ay,
  };
}

export interface VectorDimensionCandidate {
  id: string;
  page: number;
  rawText: string;
  dimension: MarkerDimension;
  /** Full bounding box including [N] / ▽ prefix */
  fullBbox: Rect;
  /** Highlight bounding box excluding leading [N] prefix (for clean canvas highlighting) */
  highlightBbox: Rect;
  orientation: 0 | 90 | 180 | 270;
  excludedFromAuto: boolean;
}

export interface PageVectorAnalysis {
  pageNumber: number;
  width: number;
  height: number;
  textItemCount: number;
  /** Number of native PDF text spans containing at least one digit */
  digitTextItemCount?: number;
  /** True when the page contains meaningful selectable numeric vector text (vs scanned / SHX outlined PDF) */
  isVectorPage: boolean;
  allCandidates: VectorDimensionCandidate[];
  autoCandidates: VectorDimensionCandidate[];
  /** Non-dimension text spans on the page (e.g. THRU, SLOT, TYP, 0, A, 1:10, captions) avoided by balloons */
  nonDimensionTextBoxes?: Rect[];
  /** Coarse drawing-geometry occupancy grid used to keep balloons in open white space */
  inkGrid?: PageInkGrid;
}

export interface AutoBalloonLayoutOptions {
  /** Reserve companion dimension tag clearance (only needed when showDimensionLabels is enabled) */
  reserveTagSpace?: boolean;
  /** Non-dimension text boxes on the page that balloons and leaders should avoid */
  textObstacles?: readonly Rect[];
  /** Coarse drawing-geometry occupancy grid so balloons favor open white space over part bodies */
  inkGrid?: PageInkGrid;
}

function multiplyMatrix(m: readonly number[], n: readonly number[]): number[] {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

function unionRects(rects: Rect[]): Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (r.x + r.width > maxX) maxX = r.x + r.width;
    if (r.y + r.height > maxY) maxY = r.y + r.height;
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

function expandRect(r: Rect, pad: number): Rect {
  return {
    x: r.x - pad,
    y: r.y - pad,
    width: r.width + pad * 2,
    height: r.height + pad * 2,
  };
}

function expandRectXY(r: Rect, padX: number, padY: number): Rect {
  return {
    x: r.x - padX,
    y: r.y - padY,
    width: r.width + padX * 2,
    height: r.height + padY * 2,
  };
}

function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

/** Exact Liang-Barsky test for whether line segment (x1,y1)-(x2,y2) intersects rectangle r. */
export function segmentIntersectsRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  r: Rect,
): boolean {
  const dx = x2 - x1;
  const dy = y2 - y1;
  let t0 = 0;
  let t1 = 1;
  const checks: Array<[number, number]> = [
    [-dx, x1 - r.x],
    [dx, r.x + r.width - x1],
    [-dy, y1 - r.y],
    [dy, r.y + r.height - y1],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false;
    } else {
      const t = q / p;
      if (p < 0) {
        if (t > t1) return false;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return false;
        if (t < t1) t1 = t;
      }
    }
  }
  return t0 <= t1;
}

/** Exact test for whether two 2D line segments intersect (excluding shared endpoints). */
export function segmentsIntersect(
  ax1: number,
  ay1: number,
  ax2: number,
  ay2: number,
  bx1: number,
  by1: number,
  bx2: number,
  by2: number,
): boolean {
  const ccw = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
    (ry - py) * (qx - px) - (qy - py) * (rx - px);
  const d1 = ccw(ax1, ay1, ax2, ay2, bx1, by1);
  const d2 = ccw(ax1, ay1, ax2, ay2, bx2, by2);
  const d3 = ccw(bx1, by1, bx2, by2, ax1, ay1);
  const d4 = ccw(bx1, by1, bx2, by2, ax2, ay2);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

function rectContainsCenter(outer: Rect, inner: Rect): boolean {
  const cx = inner.x + inner.width / 2;
  const cy = inner.y + inner.height / 2;
  return cx >= outer.x && cx <= outer.x + outer.width && cy >= outer.y && cy <= outer.y + outer.height;
}

function quantizeOrientation(ux: number, uy: number): 0 | 90 | 180 | 270 {
  if (Math.abs(ux) >= Math.abs(uy)) {
    return ux >= 0 ? 0 : 180;
  }
  // In viewport coords (y down): uy < 0 means bottom-to-top (standard CAD vertical dimension)
  return uy < 0 ? 270 : 90;
}

function spanSubRect(span: VectorTextSpan, startFrac: number, endFrac: number): Rect {
  const s = Math.max(0, Math.min(1, startFrac));
  const e = Math.max(s, Math.min(1, endFrac));
  const x0 = span.ox + span.ux * (span.advance * s);
  const y0 = span.oy + span.uy * (span.advance * s);
  const x1 = span.ox + span.ux * (span.advance * e);
  const y1 = span.oy + span.uy * (span.advance * e);
  const asc = span.fontHeight * 0.84;
  const desc = span.fontHeight * 0.1;
  const pts: [number, number][] = [
    [x0 - span.vx * desc, y0 - span.vy * desc],
    [x1 - span.vx * desc, y1 - span.vy * desc],
    [x0 + span.vx * asc, y0 + span.vy * asc],
    [x1 + span.vx * asc, y1 + span.vy * asc],
  ];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [px, py] of pts) {
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(2, maxX - minX),
    height: Math.max(2, maxY - minY),
  };
}

function isStructuredGdtFrame(frame: Rect | VectorGdtFrame): frame is VectorGdtFrame {
  return 'compartments' in frame && Array.isArray(frame.compartments);
}

/**
 * Checks whether a numeric text span sits inside a legacy plain-Rect GD&T frame
 * (kept for compatibility with synthetic Rect[] unit tests).
 */
function matchesGdtControlFrame(span: VectorTextSpan, frames: Rect[]): Rect | null {
  if (!frames.length) return null;
  // Find frames containing this span's center
  const enclosing = frames.filter((f) => rectContainsCenter(expandRect(f, 1.5), span.bbox));
  if (!enclosing.length) return null;

  for (const box of enclosing) {
    const isHorizontal = span.orientation === 0 || span.orientation === 180;
    const textMajor = isHorizontal ? span.bbox.width : span.bbox.height;
    const textMinor = isHorizontal ? span.bbox.height : span.bbox.width;
    const boxMajor = isHorizontal ? box.width : box.height;
    const boxMinor = isHorizontal ? box.height : box.width;

    // Frame height/minor dimension should be closely fitted around the text height
    if (boxMinor < textMinor * 0.9 || boxMinor > textMinor * 3.2) continue;

    // Case 1: Single outer rectangle enclosing symbol compartment + numeric compartment
    if (boxMajor >= textMajor * 1.65) {
      const spanOffset = isHorizontal
        ? span.bbox.x - box.x
        : box.y + box.height - (span.bbox.y + span.bbox.height);
      if (spanOffset >= textMinor * 0.75) {
        return box;
      }
    }

    // Case 2: Adjacent symbol compartment rectangle touching the leading edge of this value compartment
    const hasLeadingCompartment = frames.some((other) => {
      if (other === box) return false;
      if (isHorizontal) {
        const sameRow =
          Math.abs(other.y - box.y) < boxMinor * 0.35 &&
          Math.abs(other.height - box.height) < boxMinor * 0.35;
        const touchesLeft = Math.abs(other.x + other.width - box.x) < 3.5;
        const reasonableWidth = other.width >= boxMinor * 0.65 && other.width <= boxMinor * 2.2;
        return sameRow && touchesLeft && reasonableWidth;
      } else {
        const sameCol =
          Math.abs(other.x - box.x) < boxMinor * 0.35 &&
          Math.abs(other.width - box.width) < boxMinor * 0.35;
        const touchesBottom = Math.abs(other.y - (box.y + box.height)) < 3.5;
        const reasonableHeight = other.height >= boxMinor * 0.65 && other.height <= boxMinor * 2.2;
        return sameCol && touchesBottom && reasonableHeight;
      }
    });
    if (hasLeadingCompartment) {
      return box;
    }
  }
  return null;
}

interface TextCluster {
  spans: VectorTextSpan[];
  /** Exact separator string injected between spans[i] and spans[i+1] (e.g. '', ' ', '±', 'Ø', '*') */
  gapTokens: string[];
  text: string;
  orientation: 0 | 90 | 180 | 270;
  ux: number;
  uy: number;
  vx: number;
  vy: number;
  fontHeight: number;
  fullBbox: Rect;
}

const STANDALONE_KEY_PREFIX_RE = /^(?:[\[［【〔〖]\s*\d{1,3}\s*[\]］】〕〗]|[▽▼∇▿▾])$/;
const LEADING_KEY_BRACKET_RE = /^[\[［【〔〖]\s*\d{1,3}\s*[\]］】〕〗]/;

/**
 * Filters detected dimension candidates down to Key Dimensions matching the selected
 * key-characteristic symbol categories (【3】/[N], ▽ SC, ▼ CC).
 */
export function filterKeyDimensionCandidates(
  candidates: readonly VectorDimensionCandidate[],
  filter?: KeySymbolFilter,
): VectorDimensionCandidate[] {
  return candidates.filter((c) => matchesKeySymbolFilter(c.dimension, filter));
}

function normalizeKeyPrefixToken(str: string): string {
  const n = normalizeAsciiDigits(str.trim());
  const bm = n.match(/^([\[【〔〖])\s*(\d{1,3})\s*([\]】〕〗])$/);
  if (bm) {
    const useLenticular =
      bm[1] === '【' || bm[3] === '】' || bm[1] === '〔' || bm[3] === '〕' || bm[1] === '〖' || bm[3] === '〗';
    return useLenticular ? `【${bm[2]}】` : `[${bm[2]}]`;
  }
  if (/^[▽▼]$/.test(n)) return n;
  return n;
}

function projectUV(x: number, y: number, ux: number, uy: number, vx: number, vy: number): [number, number] {
  return [x * ux + y * uy, x * vx + y * vy];
}

function isSignedToleranceToken(str: string): boolean {
  const n = normalizeAsciiDigits(str.trim()).replace(/°$/, '').trim();
  return (
    /^[+-]\s*(?:\d+(?:\.\d+)?|\.\d+)$/.test(n) ||
    /^0(?:\.0+)?$/.test(n) ||
    /^\.0+$/.test(n) ||
    /^-0(?:\.0+)?$/.test(n)
  );
}

/**
 * Pure clustering & parsing pipeline over extracted spans (exported for direct unit testing).
 */
export function buildVectorDimensionCandidates(
  pageNumber: number,
  pageWidth: number,
  pageHeight: number,
  spans: VectorTextSpan[],
  frames: Array<Rect | VectorGdtFrame>,
  standard: ToleranceStandard,
  options: {
    gdtBlank?: boolean;
    smallPrimitives?: readonly FrameVectorPrimitive[];
    hSegs?: readonly AxisHSegment[];
    vSegs?: readonly AxisVSegment[];
  } = {},
): VectorDimensionCandidate[] {
  if (!spans.length) return [];

  const structuredFrames: VectorGdtFrame[] = [];
  const legacyFrames: Rect[] = [];
  for (const f of frames) {
    if (isStructuredGdtFrame(f)) structuredFrames.push(f);
    else legacyFrames.push(f);
  }

  const smallPrimitives = options.smallPrimitives ?? [];
  const hSegs = options.hSegs ?? [];
  const vSegs = options.vSegs ?? [];

  // 1. Identify non-dimension zones (title block, revision history, key-char legend, Chinese/English NOTES & stamps)
  const exclusionZones = detectNonDimensionZones(
    spans,
    pageWidth,
    pageHeight,
    structuredFrames,
    hSegs,
    vSegs,
  );

  // 2. Group collinear inline spans along the same baseline (e.g. "[3]" + "1190.1±1.5", "▽41" + [vector ±] + "0.25")
  const used = new Set<number>();
  const candidates: VectorDimensionCandidate[] = [];
  let seq = 0;

  // 1.5 Resolve structured multi-compartment vector GD&T frames first so every frame
  // binds its exact classified 14-symbol code + Compartment 1 value + Datum compartments as ONE unit.
  for (const frame of structuredFrames) {
    if (frame.compartments.length < 2) continue;
    const comp0 = expandRect(frame.compartments[0], 1.6);
    const comp1 = expandRect(frame.compartments[1], 1.8);

    const comp0Indices: number[] = [];
    const comp1Indices: number[] = [];
    const datumCompIndices: Array<{ compIdx: number; spanIndices: number[] }> = [];

    for (let si = 0; si < spans.length; si++) {
      if (used.has(si)) continue;
      const sp = spans[si];
      if (rectContainsCenter(comp0, sp.bbox)) {
        comp0Indices.push(si);
      } else if (rectContainsCenter(comp1, sp.bbox)) {
        comp1Indices.push(si);
      } else {
        for (let ci = 2; ci < frame.compartments.length; ci++) {
          if (rectContainsCenter(expandRect(frame.compartments[ci], 1.6), sp.bbox)) {
            let bucket = datumCompIndices.find((b) => b.compIdx === ci);
            if (!bucket) {
              bucket = { compIdx: ci, spanIndices: [] };
              datumCompIndices.push(bucket);
            }
            bucket.spanIndices.push(si);
            break;
          }
        }
      }
    }

    if (!comp1Indices.length) continue;

    // Sort spans inside a compartment along frame reading order
    const sortByReading = (idxs: number[]) =>
      idxs.sort((ia, ib) => {
        const a = spans[ia];
        const b = spans[ib];
        return frame.orientation === 270
          ? b.bbox.y + b.bbox.height / 2 - (a.bbox.y + a.bbox.height / 2)
          : a.bbox.x - b.bbox.x;
      });

    sortByReading(comp0Indices);
    sortByReading(comp1Indices);

    const comp0Text = comp0Indices.map((i) => spans[i].str.trim()).join('').trim();
    // Reject table rows whose first cell holds a serial number or multi-char prose label (e.g. "1", "序号")
    if (comp0Text && (/\d/.test(normalizeAsciiDigits(comp0Text)) || comp0Text.length > 2)) {
      continue;
    }

    // Determine exact GD&T symbol: text symbol in Compartment 0 -> vector stroke classifier
    let resolvedSymbol: GdtSymbolChar | null = comp0Text
      ? canonicalizeGdtSymbol(comp0Text, { allowLooseAliases: true })
      : null;
    if (!resolvedSymbol && frame.detectedSymbol) {
      resolvedSymbol = frame.detectedSymbol;
    }
    if (!resolvedSymbol && !frame.hasSymbolStrokes) {
      continue;
    }

    let comp1Text = comp1Indices
      .map((i) => spans[i].str.trim())
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

    // Handle SolidWorks/CAD symbol-font or PUA prefix char before numeric tolerance inside Compartment 1
    // (e.g. "\uF06E 0.00" or "n 0.00" when Ø uses a custom embedded symbol font)
    let inferredDiamZone = Boolean(frame.detectedDiameterZone);
    const leadSymMatch = comp1Text.match(/^([^\d\s.+-])\s*(\d+(?:\.\d+)?.*)$/);
    if (leadSymMatch) {
      const leadCh = leadSymMatch[1];
      if (leadCh === 'Ø' || leadCh === '∅' || leadCh === '⌀' || leadCh === 'Φ' || leadCh === 'φ') {
        inferredDiamZone = true;
      } else if (leadCh === 'n' || leadCh === 'ø' || leadCh.charCodeAt(0) >= 0xe000 || inferredDiamZone) {
        // CAD GDT font 'n' (Ø), PUA symbol, or stroke-verified Ø -> strip raw glyph and mark Ø zone
        inferredDiamZone = true;
        comp1Text = leadSymMatch[2].trim();
      }
    }
    // Handle CAD circled material condition modifiers (e.g. SolidWorks Ⓜ drawn as circle + 'M' text)
    // inside Compartment 1 so trailing 'M'/'L'/'S'/'P' is kept as a modifier, never a datum!
    comp1Text = comp1Text.replace(/(\d)\s+([MLSPFU])$/i, '$1 ($2)');

    datumCompIndices.sort((a, b) => a.compIdx - b.compIdx);
    const datumTokens: string[] = [];
    for (const bucket of datumCompIndices) {
      sortByReading(bucket.spanIndices);
      // Join spans inside a datum compartment (e.g. 'B' + 'M' for BⓂ -> 'BM' -> normalized to 'B')
      const dt = bucket.spanIndices
        .map((i) => spans[i].str.trim())
        .join('')
        .trim();
      if (dt) datumTokens.push(dt);
    }

    // Check for an adjacent key-characteristic prefix (【3】/[N]/▽/▼ text span or vector triangle)
    // sitting immediately before or directly above this GD&T feature control frame.
    const frameMinor = frame.orientation === 270 ? frame.bbox.width : frame.bbox.height;
    let gdtPrefixTag: string | undefined;
    let gdtPrefixSpanIdx = -1;
    let gdtFullBbox: Rect = expandRect(frame.bbox, 1.5);
    for (let si = 0; si < spans.length; si++) {
      if (used.has(si)) continue;
      const sp = spans[si];
      if (!STANDALONE_KEY_PREFIX_RE.test(sp.str.trim())) continue;
      if (sp.orientation !== frame.orientation) continue;
      const isLeading =
        frame.orientation === 0
          ? sp.bbox.x + sp.bbox.width >= frame.bbox.x - frameMinor * 1.6 &&
            sp.bbox.x + sp.bbox.width <= frame.bbox.x + 2.5 &&
            Math.abs(sp.bbox.y + sp.bbox.height / 2 - (frame.bbox.y + frame.bbox.height / 2)) <=
              frameMinor * 0.85
          : sp.bbox.y >= frame.bbox.y + frame.bbox.height - 2.5 &&
            sp.bbox.y <= frame.bbox.y + frame.bbox.height + frameMinor * 1.6 &&
            Math.abs(sp.bbox.x + sp.bbox.width / 2 - (frame.bbox.x + frame.bbox.width / 2)) <=
              frameMinor * 0.85;
      const isDirectlyAbove =
        frame.orientation === 0
          ? sp.bbox.y + sp.bbox.height >= frame.bbox.y - frameMinor * 1.4 &&
            sp.bbox.y + sp.bbox.height <= frame.bbox.y + 2 &&
            sp.bbox.x + sp.bbox.width / 2 >= frame.bbox.x - 4 &&
            sp.bbox.x + sp.bbox.width / 2 <= frame.bbox.x + frame.bbox.width + 4
          : sp.bbox.x + sp.bbox.width >= frame.bbox.x - frameMinor * 1.4 &&
            sp.bbox.x + sp.bbox.width <= frame.bbox.x + 2 &&
            sp.bbox.y + sp.bbox.height / 2 >= frame.bbox.y - 4 &&
            sp.bbox.y + sp.bbox.height / 2 <= frame.bbox.y + frame.bbox.height + 4;
      if (isLeading || isDirectlyAbove) {
        gdtPrefixSpanIdx = si;
        gdtPrefixTag = normalizeKeyPrefixToken(sp.str);
        gdtFullBbox = unionRects([gdtFullBbox, sp.bbox]);
        break;
      }
    }
    if (!gdtPrefixTag && smallPrimitives.length) {
      const vecTri = detectLeadingVectorKeyTriangle(
        frame.bbox,
        frame.orientation,
        frameMinor,
        smallPrimitives,
      );
      if (vecTri) {
        gdtPrefixTag = vecTri.symbol;
        gdtFullBbox = unionRects([gdtFullBbox, vecTri.bbox]);
      }
    }

    const sym: GdtSymbolChar = resolvedSymbol ?? '⏥';
    const zonePrefix = inferredDiamZone && !/^(?:S?Ø|∅|⌀|Φ|φ)/i.test(comp1Text) ? 'Ø' : '';
    const coreCombined = datumTokens.length
      ? `${sym} ${zonePrefix}${comp1Text} ${datumTokens.join(' ')}`
      : `${sym} ${zonePrefix}${comp1Text}`;
    const rawCombined = gdtPrefixTag ? `${gdtPrefixTag}${coreCombined}` : coreCombined;

    const parsedGdt = parseDimensionText(rawCombined, standard, {
      forceGdt: true,
      gdtSymbol: sym,
      gdtDiameterZone: inferredDiamZone,
      gdtDatum: datumTokens.length ? datumTokens.join('|') : undefined,
      gdtBlank: options.gdtBlank,
    });
    if (!parsedGdt) continue;

    // Mark all spans inside this frame as consumed
    for (const i of comp0Indices) used.add(i);
    for (const i of comp1Indices) used.add(i);
    if (gdtPrefixSpanIdx >= 0) used.add(gdtPrefixSpanIdx);
    for (const b of datumCompIndices) {
      for (const i of b.spanIndices) used.add(i);
    }

    const highlightBbox = expandRect(frame.bbox, 1.5);
    const excludedFromAuto = isExcludedFromAuto(
      rawCombined,
      frame.bbox,
      pageWidth,
      pageHeight,
      exclusionZones,
    );

    candidates.push({
      id: `vec-p${pageNumber}-${++seq}`,
      page: pageNumber,
      rawText: rawCombined,
      dimension: {
        ...parsedGdt.dimension,
        ...(gdtPrefixTag ? { prefixTag: gdtPrefixTag } : {}),
        bbox: highlightBbox,
      },
      fullBbox: gdtFullBbox,
      highlightBbox,
      orientation: frame.orientation,
      excludedFromAuto,
    });
  }

  const inlineClusters: TextCluster[] = [];

  // Sort spans by orientation, then along baseline v, then reading coordinate u
  const indexed = spans.map((s, idx) => ({ s, idx }));
  indexed.sort((a, b) => {
    if (a.s.orientation !== b.s.orientation) return a.s.orientation - b.s.orientation;
    const [au, av] = projectUV(a.s.ox, a.s.oy, a.s.ux, a.s.uy, a.s.vx, a.s.vy);
    const [bu, bv] = projectUV(b.s.ox, b.s.oy, b.s.ux, b.s.uy, b.s.vx, b.s.vy);
    if (Math.abs(av - bv) > Math.max(a.s.fontHeight, b.s.fontHeight) * 0.4) return av - bv;
    return au - bu;
  });

  for (const { s: first, idx: firstIdx } of indexed) {
    if (used.has(firstIdx)) continue;
    used.add(firstIdx);
    const group: VectorTextSpan[] = [first];
    const gapTokens: string[] = [];
    let cur = first;
    const [curU0, curV0] = projectUV(cur.ox, cur.oy, cur.ux, cur.uy, cur.vx, cur.vy);
    let tailU = curU0 + cur.advance;

    // Greedily merge immediate collinear neighbors along reading direction,
    // including CAD vector-drawn '±' / 'Ø' / '×' symbols sitting in the gap between spans!
    for (const { s: next, idx: nextIdx } of indexed) {
      if (used.has(nextIdx) || next.orientation !== first.orientation) continue;
      const maxH = Math.max(cur.fontHeight, next.fontHeight);
      const minH = Math.min(cur.fontHeight, next.fontHeight);
      const [nu, nv] = projectUV(next.ox, next.oy, first.ux, first.uy, first.vx, first.vy);
      const dv = Math.abs(nv - curV0);
      const gap = nu - tailU;
      if (gap < -maxH * 0.35 || gap > maxH * 1.85) continue;

      const prevTrim = group[group.length - 1].str.trim();
      const prevNorm = normalizeAsciiDigits(prevTrim);
      const nextTrim = next.str.trim();
      const nextNorm = normalizeAsciiDigits(nextTrim);

      // A leading key-characteristic tag ([3], 【3】, ▽, ▼) always starts a NEW dimension, never a suffix!
      if (
        nextTrim.startsWith('[') ||
        nextTrim.startsWith('【') ||
        LEADING_KEY_BRACKET_RE.test(nextTrim) ||
        /^[▽▼∇▿▾]/.test(nextNorm)
      ) {
        continue;
      }

      const prevIsKeyPrefix = STANDALONE_KEY_PREFIX_RE.test(prevTrim);
      const prevIsPrefixSym =
        prevIsKeyPrefix ||
        /^(?:S?Ø|SR|R|直径|半径)$/.test(prevNorm) ||
        Boolean(canonicalizeGdtSymbol(prevNorm, { allowLooseAliases: false }));
      const prevIsStandalonePm = prevNorm === '±';
      const nextStartsPm = nextNorm.startsWith('±');
      const prevIsStandaloneSign =
        (prevNorm === '+' || prevNorm === '-') &&
        /^(?:\d+(?:\.\d+)?|\.\d+)°?$/.test(nextNorm);
      const nextIsDimSuffix = DIMENSION_SUFFIX_REGEX.test(nextTrim);

      // Vertical center overlap check (allows smaller centered tolerances like 41 ±0.25 or SegoeUISymbol ▽)
      const curCenterV = curV0 + cur.fontHeight * 0.42;
      const nextCenterV = nv + next.fontHeight * 0.42;
      const centerAligned = Math.abs(nextCenterV - curCenterV) <= maxH * 0.48;

      // Probe for CAD vector-drawn '±', 'Ø', or '×' inside the gap between cur and next!
      // Solves SolidWorks / AutoCAD SimSun/FangSong drawings where '±' is drawn as 3 vector strokes
      // between "▽41" & "0.25", "▽71" & "0.3", "▽49" & "0.3", vertical "▽4" & "0.1", etc.
      let vectorGapSym: '±' | 'Ø' | '*' | null = null;
      if (
        smallPrimitives.length > 0 &&
        gap >= maxH * 0.14 &&
        gap <= maxH * 1.8 &&
        (dv <= maxH * 0.62 || centerAligned)
      ) {
        const groupHasPm = group.some((g) => g.str.includes('±')) || gapTokens.includes('±');
        const canBridgePm =
          !groupHasPm &&
          /\d°?$/.test(prevNorm) &&
          /^(?:\d+(?:\.\d+)?|\.\d+)°?$/.test(nextNorm);
        const canBridgeDiam =
          /(?:[-*xX×]|\d\s*-)$/.test(prevNorm) &&
          /^\d+(?:\.\d+)?/.test(nextNorm);
        const canBridgeMult =
          /^\d{1,2}$/.test(prevNorm) &&
          /^(?:S?Ø|SR|R\s*\d|\d+(?:\.\d+)?)/.test(nextNorm);

        if (canBridgePm || canBridgeDiam || canBridgeMult) {
          const detected = detectVectorGapSymbol(
            {
              ux: first.ux,
              uy: first.uy,
              vx: first.vx,
              vy: first.vy,
              orientation: first.orientation,
              prevEndU: tailU,
              nextStartU: nu,
              baseV: curV0,
              fontHeight: maxH,
              allowDiameter: canBridgeDiam,
              allowMultiply: canBridgeMult,
            },
            smallPrimitives,
          );
          if (
            (detected === '±' && canBridgePm) ||
            (detected === 'Ø' && canBridgeDiam) ||
            (detected === '*' && canBridgeMult)
          ) {
            vectorGapSym = detected;
          }
        }
      }

      // Height-ratio guard: relax for vector-± tolerances, inline ± tolerances, and key-characteristic prefixes
      // (SolidWorks often renders tolerances at 0.5x–0.7x nominal height, and ▽/▼ in SegoeUISymbol at 0.5x–0.8x).
      if (vectorGapSym === '±' || nextStartsPm || prevIsStandalonePm || prevIsKeyPrefix) {
        if (minH < maxH * 0.4) continue;
      } else {
        // Do not inline-merge stacked sub/superscript tolerances (+0.3 / -0, or same-height +0.1 / -0.25)
        if (isSignedToleranceToken(next.str)) {
          if (minH < maxH * 0.72) continue;
          // Even when the tolerance uses the exact same font height as the nominal (e.g. "2*Ø4.5" + "+0.1" / "-0.25"),
          // keep it unmerged if another signed tolerance sits vertically stacked right above or below it!
          const hasStackedTolSibling = indexed.some(({ s: other, idx: oIdx }) => {
            if (oIdx === nextIdx || used.has(oIdx)) return false;
            if (other.orientation !== first.orientation) return false;
            if (!isSignedToleranceToken(other.str)) return false;
            const [ou, ov] = projectUV(other.ox, other.oy, first.ux, first.uy, first.vx, first.vy);
            const duSib = Math.abs(ou - nu);
            const dvSib = Math.abs(ov - nv);
            return duSib <= maxH * 0.95 && dvSib >= maxH * 0.45 && dvSib <= maxH * 2.05;
          });
          if (hasStackedTolSibling) continue;
        }
        if (minH < maxH * 0.62) continue;
      }

      const maxGap = vectorGapSym
        ? maxH * 1.8
        : prevIsKeyPrefix
          ? maxH * 1.55
          : prevIsPrefixSym
            ? maxH * 1.45
            : prevIsStandalonePm || nextStartsPm
              ? maxH * 1.35
              : prevIsStandaloneSign
                ? maxH * 1.25
                : nextIsDimSuffix
                  ? maxH * 1.35
                  : maxH * 0.95;
      const maxDv =
        vectorGapSym === '±' || prevIsKeyPrefix || prevIsStandalonePm || nextStartsPm
          ? maxH * 0.58
          : prevIsPrefixSym || prevIsStandaloneSign
            ? maxH * 0.45
            : maxH * 0.35;

      const vAligned =
        dv <= maxDv ||
        ((vectorGapSym === '±' || nextStartsPm || prevIsStandalonePm || prevIsKeyPrefix) &&
          centerAligned);

      if (vAligned && gap >= -maxH * 0.35 && gap <= maxGap) {
        // Never inline-merge a parenthesized note list number "(1)" into a prose sentence (handled by prose guard)
        if (/^\(\s*\d{1,2}\s*\)$/.test(prevNorm) && /^[A-Za-z\u4e00-\u9fa5]{2,}/.test(nextTrim)) continue;
        // Avoid merging two completely separate plain dimensions sitting side-by-side UNLESS bridged by vector ± / ×
        const prevIsPlainNum = /^(?:[▽▼]\s*)?\d+(?:\.\d+)?°?$/.test(prevNorm);
        const nextIsPlainNum = /^\d+(?:\.\d+)?°?$/.test(nextNorm);
        if (!vectorGapSym && prevIsPlainNum && nextIsPlainNum && gap > maxH * 0.22) continue;

        // Avoid merging a standalone section-cut / view letter (e.g. "B" next to "▽49±0.3") onto a non-GD&T cluster
        const groupHasGdt = Boolean(canonicalizeGdtSymbol(group[0].str.trim(), { allowLooseAliases: false }));
        if (!groupHasGdt && /^[A-Z]$/.test(nextTrim) && gap > maxH * 0.2) continue;

        const sep = vectorGapSym ?? (gap > maxH * 0.22 ? ' ' : '');
        const combinedPreview = `${group.map((g) => g.str).join('')}${sep}${next.str}`;
        if (combinedPreview.length > 48) continue;

        used.add(nextIdx);
        gapTokens.push(sep);
        group.push(next);
        cur = next;
        tailU = Math.max(tailU, nu + next.advance);
      }
    }

    let text = '';
    for (let i = 0; i < group.length; i++) {
      if (i > 0) {
        const sep = gapTokens[i - 1] ?? '';
        if (sep === ' ' && text.endsWith(' ')) {
          gapTokens[i - 1] = '';
        } else {
          text += sep;
        }
      }
      text += group[i].str;
    }

    inlineClusters.push({
      spans: group,
      gapTokens,
      text: text.trim(),
      orientation: first.orientation,
      ux: first.ux,
      uy: first.uy,
      vx: first.vx,
      vy: first.vy,
      fontHeight: Math.max(...group.map((g) => g.fontHeight)),
      fullBbox: unionRects(group.map((g) => g.bbox)),
    });
  }

  // 3. Attach stacked unilateral/asymmetric tolerances (+0.3 / -0, +1.0° / -.0°) to their host nominal cluster
  const consumedCluster = new Set<number>();
  const finalClusters: Array<TextCluster & { extraSpans?: VectorTextSpan[]; suffixSpans?: VectorTextSpan[] }> = [];

  for (let i = 0; i < inlineClusters.length; i++) {
    if (consumedCluster.has(i)) continue;
    const host = inlineClusters[i];
    const hostNorm = normalizeAsciiDigits(host.text);
    // Consider clusters that look like a nominal without ± (including angles like 89° / 90° and 【3】/▽/▼ prefixes),
    // OR nominal with one half-attached tolerance (e.g. OCR "[3]0.7-0")
    const looksLikeNominal =
      !hostNorm.includes('±') &&
      /^(?:[\[【〔〖]\d{1,3}[\]】〕〗]\s*|[▽▼]\s*)?(?:[a-z]\s+)?(?:\d+[*xX](?:\d+-)?|\d+-(?=(?:S?Ø|SR|R\s*\d|M\d|C\d)))?(?:S?Ø|SR|R|M|C)?\s*\d+(?:\.\d+)?°?$/.test(
        hostNorm,
      );
    const halfTolMatch =
      !looksLikeNominal && !hostNorm.includes('±')
        ? hostNorm.match(
            /^((?:[\[【〔〖]\d{1,3}[\]】〕〗]\s*|[▽▼]\s*)?(?:[a-z]\s+)?(?:\d+[*xX](?:\d+-)?|\d+-(?=(?:S?Ø|SR|R\s*\d|M\d|C\d)))?(?:S?Ø|SR|R|M|C)?\s*\d+(?:\.\d+)?°?)\s*([+-]\s*(?:\d+(?:\.\d+)?|\.\d+)°?)$/,
          )
        : null;

    if (looksLikeNominal || halfTolMatch) {
      const hostTailSpan = host.spans[host.spans.length - 1];
      const [hostStartU, hostV] = projectUV(
        host.spans[0].ox,
        host.spans[0].oy,
        host.ux,
        host.uy,
        host.vx,
        host.vy,
      );
      const [tailBaseU] = projectUV(
        hostTailSpan.ox,
        hostTailSpan.oy,
        host.ux,
        host.uy,
        host.vx,
        host.vy,
      );
      const hostEndU = tailBaseU + hostTailSpan.advance;

      const nearbyTols: Array<{
        idx: number;
        cluster: TextCluster;
        resolvedText: string;
        vOffset: number;
        uGap: number;
      }> = [];
      for (let j = 0; j < inlineClusters.length; j++) {
        if (i === j || consumedCluster.has(j)) continue;
        const cand = inlineClusters[j];
        if (cand.orientation !== host.orientation) continue;
        if (cand.fontHeight > host.fontHeight * 1.25) continue;

        let resolvedText = cand.text;
        let isTol = isSignedToleranceToken(resolvedText);
        // Rescue stacked tolerances whose leading '+' or '-' is drawn as vector strokes
        if (
          !isTol &&
          smallPrimitives.length > 0 &&
          cand.spans.length === 1 &&
          /^(?:\d+(?:\.\d+)?|\.\d+)°?$/.test(normalizeAsciiDigits(cand.text.trim()))
        ) {
          const vecSign = detectLeadingVectorSign(cand.spans[0], smallPrimitives);
          if (vecSign) {
            resolvedText = `${vecSign}${cand.text.trim()}`;
            isTol = true;
          }
        }
        if (!isTol) continue;

        const [cu, cv] = projectUV(
          cand.spans[0].ox,
          cand.spans[0].oy,
          host.ux,
          host.uy,
          host.vx,
          host.vy,
        );
        const uGap = cu - hostEndU;
        const vOffset = cv - hostV;
        // Tolerance tokens sit right after nominal end (or stacked beside the tail when half-attached)
        const minUGap = halfTolMatch
          ? -Math.max(host.fontHeight * 3.8, hostTailSpan.advance + host.fontHeight * 1.4)
          : -host.fontHeight * 0.6;
        if (
          uGap >= minUGap &&
          uGap <= host.fontHeight * 2.2 &&
          cu >= hostStartU - host.fontHeight * 0.5 &&
          Math.abs(vOffset) <= host.fontHeight * 2.2
        ) {
          nearbyTols.push({ idx: j, cluster: cand, resolvedText, vOffset, uGap });
        }
      }

      if (halfTolMatch && nearbyTols.length >= 1) {
        nearbyTols.sort((a, b) => Math.abs(a.uGap) - Math.abs(b.uGap));
        const mate = nearbyTols[0];
        if (/[+-]/.test(normalizeAsciiDigits(mate.resolvedText))) {
          consumedCluster.add(mate.idx);
          finalClusters.push({
            ...host,
            text: `${halfTolMatch[1]} ${mate.resolvedText} ${halfTolMatch[2]}`,
            extraSpans: [...mate.cluster.spans],
            fullBbox: unionRects([host.fullBbox, mate.cluster.fullBbox]),
          });
          continue;
        }
      }

      if (looksLikeNominal && nearbyTols.length >= 2) {
        // Pick the closest two stacked tolerance items (one higher vOffset, one lower vOffset)
        nearbyTols.sort((a, b) => Math.abs(a.uGap) - Math.abs(b.uGap));
        const pair = nearbyTols.slice(0, 2);
        // Require at least one explicit + or - sign among the pair
        const hasSign = pair.some((p) => /[+-]/.test(normalizeAsciiDigits(p.resolvedText)));
        const verticalSep = Math.abs(pair[0].vOffset - pair[1].vOffset);
        if (hasSign && verticalSep >= host.fontHeight * 0.25) {
          // Order upper deviation first (larger vOffset along ascender direction)
          pair.sort((a, b) => b.vOffset - a.vOffset);
          consumedCluster.add(pair[0].idx);
          consumedCluster.add(pair[1].idx);
          const extra = [...pair[0].cluster.spans, ...pair[1].cluster.spans];
          let stackedFullBbox = unionRects([host.fullBbox, pair[0].cluster.fullBbox, pair[1].cluster.fullBbox]);
          let stackedText = `${host.text} ${pair[0].resolvedText} ${pair[1].resolvedText}`;

          // Also absorb an immediate trailing standard suffix (e.g. "11.00 +0.08 0.00" + "THRU")
          // into fullBbox so balloon placement never covers the suffix text.
          let stackedEndU = hostEndU;
          for (const sp of extra) {
            const [su] = projectUV(sp.ox, sp.oy, host.ux, host.uy, host.vx, host.vy);
            if (su + sp.advance > stackedEndU) stackedEndU = su + sp.advance;
          }
          let suffixSpans: VectorTextSpan[] | undefined;
          for (let k = 0; k < inlineClusters.length; k++) {
            if (k === i || consumedCluster.has(k)) continue;
            const suf = inlineClusters[k];
            if (suf.orientation !== host.orientation) continue;
            if (!DIMENSION_SUFFIX_REGEX.test(suf.text.trim())) continue;
            const [su, sv] = projectUV(
              suf.spans[0].ox,
              suf.spans[0].oy,
              host.ux,
              host.uy,
              host.vx,
              host.vy,
            );
            const sGap = su - stackedEndU;
            if (
              sGap >= -host.fontHeight * 0.5 &&
              sGap <= host.fontHeight * 1.6 &&
              Math.abs(sv - hostV) <= host.fontHeight * 0.55
            ) {
              consumedCluster.add(k);
              stackedText = `${stackedText} ${suf.text.trim()}`;
              suffixSpans = [...suf.spans];
              stackedFullBbox = unionRects([stackedFullBbox, suf.fullBbox]);
              break;
            }
          }

          finalClusters.push({
            ...host,
            text: stackedText,
            extraSpans: extra,
            ...(suffixSpans ? { suffixSpans } : {}),
            fullBbox: stackedFullBbox,
          });
          continue;
        }
      }
    }

    finalClusters.push(host);
  }

  // Collect standalone unconsumed key-characteristic text spans (【3】/[N]/▽/▼) that sit directly ABOVE
  // (rather than inline-left of) a dimension, so we can attach them in Step 4.5.
  const standaloneKeyClusters = finalClusters.filter(
    (cl) => cl.spans.length === 1 && STANDALONE_KEY_PREFIX_RE.test(cl.text.trim()),
  );
  const usedStandaloneKeys = new Set<TextCluster>();

  // 4. Parse each cluster into a structured dimension candidate & compute clipped highlightBbox
  for (const cluster of finalClusters) {
    // Check if this cluster sits inside a legacy plain-Rect GD&T feature control frame
    const singleNumeric =
      cluster.spans.length === 1 && /^\s*(?:Ø)?\d+(?:\.\d+)?\s*$/.test(normalizeAsciiDigits(cluster.text));
    const gdtFrame = singleNumeric ? matchesGdtControlFrame(cluster.spans[0], legacyFrames) : null;

    const parsed = parseDimensionText(cluster.text, standard, {
      forceGdt: Boolean(gdtFrame),
      gdtSymbol: gdtFrame ? '⏥' : undefined,
      gdtBlank: options.gdtBlank,
    });
    if (!parsed) continue;

    // Reject parenthesized note-list bullets like "(1)", "(2)", ..., "(15)" standing immediately
    // before English or Chinese technical note prose on the same baseline!
    if (
      parsed.dimension.sourceKind === 'standard' &&
      !parsed.dimension.featureSymbol &&
      /^\(\s*\d{1,2}\s*\)$/.test(normalizeAsciiDigits(cluster.text.trim())) &&
      isInlineNoteListBullet(cluster, spans)
    ) {
      continue;
    }

    // Compute highlightBbox excluding leading [N] / ▽ prefix and trailing Chinese notes (Image 4 style!)
    let highlightBbox = computeClippedHighlightRect(
      cluster,
      parsed.bodyStartIndex,
      parsed.bodyEndIndex,
      gdtFrame,
    );
    let fullBbox = gdtFrame ? unionRects([cluster.fullBbox, gdtFrame]) : { ...cluster.fullBbox };
    let rawText = cluster.text;
    const dimension: MarkerDimension = {
      ...parsed.dimension,
      bbox: highlightBbox,
    };

    // 4.5 Detect SolidWorks/CAD vector-drawn leading Ø symbol (e.g. Ø11.00 +0.08/0.00 THRU, Ø3.38±0.10 THRU)
    // and wrapping reference parentheses ( 268.00 ) / basic dimension frame [ 176.94 ].
    if (dimension.sourceKind !== 'gdt' && smallPrimitives.length) {
      if (!dimension.featureSymbol) {
        const diamRect = detectLeadingVectorDiameter(
          highlightBbox,
          cluster.orientation,
          cluster.fontHeight,
          smallPrimitives,
        );
        if (diamRect) {
          dimension.featureSymbol = 'Ø';
          if (!/^S?Ø/i.test(rawText.trim())) {
            rawText = `Ø${rawText}`;
            dimension.rawText = rawText;
          }
          const padDiam = expandRect(diamRect, 1.0);
          highlightBbox = unionRects([highlightBbox, padDiam]);
          fullBbox = unionRects([fullBbox, padDiam]);
        }
      }
      const delim = detectWrappingVectorDelimiters(
        highlightBbox,
        cluster.orientation,
        cluster.fontHeight,
        smallPrimitives,
        hSegs,
        vSegs,
      );
      if (delim) {
        const padDelim = expandRect(delim.bbox, 1.0);
        highlightBbox = unionRects([highlightBbox, padDelim]);
        fullBbox = unionRects([fullBbox, padDelim]);
      }
    }

    // 4.6 Detect key-characteristic symbols (▽/▼ vector triangles or standalone text 【N】/[N]/▽/▼
    // placed directly above a dimension) when not already captured inline.
    if (!dimension.prefixTag) {
      if (smallPrimitives.length) {
        const vecTri = detectLeadingVectorKeyTriangle(
          highlightBbox,
          cluster.orientation,
          cluster.fontHeight,
          smallPrimitives,
        );
        if (vecTri) {
          dimension.prefixTag = vecTri.symbol;
          rawText = `${vecTri.symbol}${rawText}`;
          dimension.rawText = rawText;
          fullBbox = unionRects([fullBbox, vecTri.bbox]);
        }
      }
      if (!dimension.prefixTag && standaloneKeyClusters.length) {
        const fh = cluster.fontHeight;
        const aboveHit = standaloneKeyClusters.find((kc) => {
          if (usedStandaloneKeys.has(kc)) return false;
          if (kc.orientation !== cluster.orientation) return false;
          const kb = kc.fullBbox;
          if (cluster.orientation === 0) {
            const gapY = highlightBbox.y - (kb.y + kb.height);
            const kcx = kb.x + kb.width / 2;
            return (
              gapY >= -fh * 0.15 &&
              gapY <= fh * 1.15 &&
              kcx >= highlightBbox.x - fh * 0.3 &&
              kcx <= highlightBbox.x + highlightBbox.width + fh * 0.3
            );
          }
          if (cluster.orientation === 270) {
            const gapX = highlightBbox.x - (kb.x + kb.width);
            const kcy = kb.y + kb.height / 2;
            return (
              gapX >= -fh * 0.15 &&
              gapX <= fh * 1.15 &&
              kcy >= highlightBbox.y - fh * 0.3 &&
              kcy <= highlightBbox.y + highlightBbox.height + fh * 0.3
            );
          }
          return false;
        });
        if (aboveHit) {
          usedStandaloneKeys.add(aboveHit);
          const tag = normalizeKeyPrefixToken(aboveHit.text);
          dimension.prefixTag = tag;
          rawText = `${tag}${rawText}`;
          dimension.rawText = rawText;
          fullBbox = unionRects([fullBbox, aboveHit.fullBbox]);
        }
      }
    }

    dimension.bbox = { ...highlightBbox };

    const excludedFromAuto = isExcludedFromAuto(
      rawText,
      fullBbox,
      pageWidth,
      pageHeight,
      exclusionZones,
    );

    candidates.push({
      id: `vec-p${pageNumber}-${++seq}`,
      page: pageNumber,
      rawText,
      dimension,
      fullBbox,
      highlightBbox,
      orientation: cluster.orientation,
      excludedFromAuto,
    });
  }

  // 5. Trim overlapping capture boxes in dense dimension stacks so green frames never collide
  deoverlapCandidateHighlightBoxes(candidates);

  return candidates;
}

/**
 * Resolves any pairwise overlap between dimension capture boxes (`highlightBbox`) on the same page
 * by trimming along the smaller overlap axis at the exact midpoint, leaving a crisp visual gap.
 */
export function deoverlapCandidateHighlightBoxes(
  candidates: VectorDimensionCandidate[],
  minGap = 0.8,
): void {
  if (candidates.length < 2) return;
  const minDim = 4;

  for (let pass = 0; pass < 4; pass++) {
    let adjusted = false;
    for (let i = 0; i < candidates.length; i++) {
      for (let j = i + 1; j < candidates.length; j++) {
        const a = candidates[i].highlightBbox;
        const b = candidates[j].highlightBbox;
        const ovX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) + minGap;
        const ovY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) + minGap;
        if (ovX <= 0 || ovY <= 0) continue;

        if (ovY <= ovX) {
          // Stacked vertically (most common in dense CAD dimension ladders)
          const top = a.y + a.height / 2 <= b.y + b.height / 2 ? a : b;
          const bot = top === a ? b : a;
          const topBottom = top.y + top.height;
          if (topBottom + minGap <= bot.y) continue;
          const midY = (topBottom + bot.y) / 2;
          const newTopBottom = Math.max(top.y + minDim, midY - minGap / 2);
          const botBottom = bot.y + bot.height;
          const newBotY = Math.min(botBottom - minDim, Math.max(newTopBottom + minGap, midY + minGap / 2));
          const nextTopH = Math.max(minDim, newTopBottom - top.y);
          const nextBotH = Math.max(minDim, botBottom - newBotY);
          if (Math.abs(nextTopH - top.height) > 0.05 || Math.abs(newBotY - bot.y) > 0.05) {
            top.height = nextTopH;
            bot.y = newBotY;
            bot.height = nextBotH;
            adjusted = true;
          }
        } else {
          // Side-by-side horizontally
          const left = a.x + a.width / 2 <= b.x + b.width / 2 ? a : b;
          const right = left === a ? b : a;
          const leftRight = left.x + left.width;
          if (leftRight + minGap <= right.x) continue;
          const midX = (leftRight + right.x) / 2;
          const newLeftRight = Math.max(left.x + minDim, midX - minGap / 2);
          const rightRight = right.x + right.width;
          const newRightX = Math.min(rightRight - minDim, Math.max(newLeftRight + minGap, midX + minGap / 2));
          const nextLeftW = Math.max(minDim, newLeftRight - left.x);
          const nextRightW = Math.max(minDim, rightRight - newRightX);
          if (Math.abs(nextLeftW - left.width) > 0.05 || Math.abs(newRightX - right.x) > 0.05) {
            left.width = nextLeftW;
            right.x = newRightX;
            right.width = nextRightW;
            adjusted = true;
          }
        }
      }
    }
    if (!adjusted) break;
  }

  for (const c of candidates) {
    c.dimension.bbox = { ...c.highlightBbox };
  }
}

/**
 * Estimates relative visual advance width for a single character so substring clipping
 * on mixed half-width ASCII + full-width CJK spans (e.g. "[3]1122.2±0.85满足尺寸/...")
 * matches true glyph positions instead of dividing uniformly by character count.
 */
export function estimateCharVisualWidth(ch: string, isMonospace = false): number {
  const code = ch.charCodeAt(0);
  // CJK Unified Ideographs, CJK Symbols/Punctuation, Fullwidth Forms
  if (
    (code >= 0x2e80 && code <= 0x9fff) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xff01 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6)
  ) {
    return 1.0;
  }
  if (isMonospace) return 0.6;
  if (ch === ' ' || ch === '\u00a0') return 0.28;
  if (ch === '.' || ch === ',' || ch === ':' || ch === ';' || ch === '!' || ch === '|' || ch === "'" || ch === 'i' || ch === 'l') {
    return 0.28;
  }
  if (ch === '[' || ch === ']' || ch === '(' || ch === ')' || ch === '/' || ch === '\\' || ch === '-') {
    return 0.3;
  }
  if (ch >= '0' && ch <= '9') return 0.56;
  if (ch === '±' || ch === '+' || ch === '*' || ch === '×' || ch === '°') return 0.64;
  if (ch === '▽' || ch === '▼') return 0.96;
  if (ch === 'Ø' || ch === '∅' || ch === 'Φ' || ch === 'φ') return 0.76;
  if (ch === 'W' || ch === 'M' || ch === 'm' || ch === 'w' || ch === '%') return 0.76;
  if (ch >= 'A' && ch <= 'Z') return 0.64;
  if (ch >= 'a' && ch <= 'z') return 0.5;
  return 0.6;
}

export function computeWeightedSpanFractions(
  str: string,
  localStart: number,
  localEnd: number,
  fontFamily?: string,
): [number, number] {
  const len = str.length;
  if (len <= 0) return [0, 1];
  const s = Math.max(0, Math.min(len, localStart));
  const e = Math.max(s, Math.min(len, localEnd));
  if (s === 0 && e === len) return [0, 1];

  const isMonospace = Boolean(fontFamily && /mono|courier|consolas/i.test(fontFamily));
  let total = 0;
  let beforeStart = 0;
  let beforeEnd = 0;
  for (let i = 0; i < len; i++) {
    const w = estimateCharVisualWidth(str[i], isMonospace);
    if (i < s) beforeStart += w;
    if (i < e) beforeEnd += w;
    total += w;
  }
  if (total <= 0) return [s / len, e / len];
  return [beforeStart / total, beforeEnd / total];
}

function computeClippedHighlightRect(
  cluster: TextCluster & { extraSpans?: VectorTextSpan[] },
  bodyStartIndex: number,
  bodyEndIndex: number,
  gdtFrame: Rect | null,
): Rect {
  if (gdtFrame) {
    return expandRect(gdtFrame, 1.5);
  }

  // Account for any leading whitespace trimmed when building cluster.text
  const firstStr = cluster.spans[0]?.str ?? '';
  const leadingTrimOffset = firstStr.length - firstStr.trimStart().length;
  const targetStart = bodyStartIndex + leadingTrimOffset;
  const targetEnd = bodyEndIndex + leadingTrimOffset;

  const rects: Rect[] = [];
  let charPos = 0;

  for (let i = 0; i < cluster.spans.length; i++) {
    const span = cluster.spans[i];
    if (i > 0) {
      const gapStr = cluster.gapTokens[i - 1] ?? '';
      charPos += gapStr.length;
    }
    const spanLen = span.str.length;
    const spanStart = charPos;
    const spanEnd = charPos + spanLen;
    charPos = spanEnd;

    if (spanEnd <= targetStart || spanStart >= targetEnd) continue;
    const localStart = Math.max(0, targetStart - spanStart);
    const localEnd = Math.min(spanLen, targetEnd - spanStart);
    if (spanLen <= 0 || localEnd <= localStart) continue;

    if (localStart === 0 && localEnd === spanLen) {
      rects.push(span.bbox);
    } else {
      const [startFrac, endFrac] = computeWeightedSpanFractions(
        span.str,
        localStart,
        localEnd,
        span.fontFamily,
      );
      rects.push(spanSubRect(span, startFrac, endFrac));
    }
  }

  if (cluster.extraSpans?.length) {
    for (const s of cluster.extraSpans) rects.push(s.bbox);
  }

  const base = rects.length ? unionRects(rects) : cluster.fullBbox;
  const fromOcr = cluster.spans.every((s) => s.fromOcr);
  if (fromOcr) {
    return expandRectXY(base, 0.4, 0.2);
  }
  const isVert = cluster.orientation === 90 || cluster.orientation === 270;
  return isVert ? expandRectXY(base, 0.5, 1.5) : expandRectXY(base, 1.5, 0.5);
}

function isNoteProseText(str: string): boolean {
  const t = str.trim();
  if (!t) return false;
  if (/[\u4e00-\u9fa5]{5,}/.test(t)) return true;
  // English engineering note sentence / clause (at least 3 words / >=12 letters, or numbered note text)
  const words = t.match(/[A-Za-z]{2,}/g);
  if (words && words.length >= 3 && t.replace(/[^A-Za-z]/g, '').length >= 10) return true;
  if (/^(?:\(\s*\d{1,2}\s*\)|\d{1,2}\s*[.)])\s*[A-Za-z]{2,}/.test(t)) return true;
  if (/^(?:MATERIAL|SURFACE|FINISH|TOLERANCE|UNLESS\s+OTHERWISE|REFER\s+TO|ACCEPTABLE|PRODUCER|SHIPMENT|DEVIATIONS)\b/i.test(t)) {
    return true;
  }
  return false;
}

/**
 * Checks whether a standalone parenthesized integer like "(1)", "(6)", "(15)" sits directly
 * to the left of an English or Chinese prose line on the same baseline (note list bullet).
 */
function isInlineNoteListBullet(cluster: TextCluster, spans: VectorTextSpan[]): boolean {
  if (cluster.orientation !== 0) return false;
  const b = cluster.fullBbox;
  const cy = b.y + b.height / 2;
  const rightEdge = b.x + b.width;
  const maxGap = Math.max(18, cluster.fontHeight * 3.2);
  const maxDy = Math.max(3.5, cluster.fontHeight * 0.6);

  return spans.some((s) => {
    if (s.orientation !== 0) return false;
    const scy = s.bbox.y + s.bbox.height / 2;
    if (Math.abs(scy - cy) > maxDy) return false;
    const gap = s.bbox.x - rightEdge;
    if (gap < -2 || gap > maxGap) return false;
    const st = s.str.trim();
    return /^[A-Za-z]{2,}|^3D\b|^2D\b|^[\u4e00-\u9fa5]{2,}/.test(st);
  });
}

/**
 * Snaps a table anchor (such as Revision History or Key Product Characteristics) to its exact
 * enclosing vector grid rectangle from hSegs / vSegs so multi-row tables of ANY height are
 * excluded with pixel precision while never spilling onto neighboring drawing views.
 */
function snapTableAnchorToVectorGrid(
  anchorBbox: Rect,
  hSegs: readonly AxisHSegment[],
  vSegs: readonly AxisVSegment[],
  maxTableHeight: number,
): Rect | null {
  if (!hSegs.length || !vSegs.length) return null;
  const acx = anchorBbox.x + anchorBbox.width / 2;
  const topLimit = anchorBbox.y - 36;
  const botLimit = anchorBbox.y + anchorBbox.height + 24;

  // Find candidate horizontal header top border sitting just above the anchor & spanning across it
  const topBorders = hSegs
    .filter(
      (h) =>
        h.y >= topLimit &&
        h.y <= anchorBbox.y + 3 &&
        h.x1 <= anchorBbox.x + 8 &&
        h.x2 >= anchorBbox.x + anchorBbox.width - 8 &&
        h.x2 - h.x1 >= Math.max(40, anchorBbox.width * 0.9),
    )
    .sort((a, b) => Math.abs(anchorBbox.y - a.y) - Math.abs(anchorBbox.y - b.y));

  for (const topH of topBorders.slice(0, 6)) {
    const leftV = vSegs.find(
      (v) =>
        Math.abs(v.x - topH.x1) <= 3.5 &&
        v.y1 <= topH.y + 4 &&
        v.y2 >= botLimit &&
        v.y2 - topH.y <= maxTableHeight,
    );
    const rightV = vSegs.find(
      (v) =>
        Math.abs(v.x - topH.x2) <= 3.5 &&
        v.y1 <= topH.y + 4 &&
        v.y2 >= botLimit &&
        v.y2 - topH.y <= maxTableHeight,
    );
    if (!leftV || !rightV) continue;

    // Confirm matching bottom horizontal border spanning [topH.x1, topH.x2]
    const maxBottomY = Math.min(leftV.y2, rightV.y2) + 3.5;
    const rowLines = hSegs.filter(
      (h) =>
        h.y > topH.y + 4 &&
        h.y <= maxBottomY &&
        Math.abs(h.x1 - topH.x1) <= 4.5 &&
        Math.abs(h.x2 - topH.x2) <= 4.5 &&
        acx >= h.x1 &&
        acx <= h.x2,
    );
    if (!rowLines.length) continue;

    const bottomY = Math.max(...rowLines.map((h) => h.y));
    if (bottomY - topH.y >= 24 && bottomY - topH.y <= maxTableHeight) {
      return {
        x: topH.x1 - 2,
        y: topH.y - 2,
        width: topH.x2 - topH.x1 + 4,
        height: bottomY - topH.y + 4,
      };
    }
  }
  return null;
}

function detectNonDimensionZones(
  spans: VectorTextSpan[],
  pageWidth: number,
  pageHeight: number,
  structuredFrames: readonly VectorGdtFrame[] = [],
  hSegs: readonly AxisHSegment[] = [],
  vSegs: readonly AxisVSegment[] = [],
): Rect[] {
  const zones: Rect[] = [];

  // 1a. Chinese Title block & unindicated tolerance table: strictly short table header cells in bottom-right quadrant.
  // Avoid matching long technical-requirement sentences on the left side that mention "未注尺寸/未注公差".
  const titleAnchors = spans.filter((s) => {
    const trimmed = s.str.trim();
    if (trimmed.length > 18) return false;
    if (s.bbox.x < pageWidth * 0.36 || s.bbox.y < pageHeight * 0.66) return false;
    return /^(?:未注公差|未注尺寸|未标尺寸|未注线性公差|一般公差|金属件公差|塑胶件公差|模塑件公差|零件名称|零件图号|第一视角投影|所有尺寸为公制|材料\/|表面处理|设计\/|制图\/|审核\/|批准\/|图幅\/|比例\/|版本\/|页码)/.test(
      trimmed,
    ) || /(?:\d+\s*[≤<]\s*d?\s*[≤<]?\s*\d+|(?:^|[^0-9])d\s*<\s*\d+)/i.test(trimmed);
  });
  if (titleAnchors.length >= 2) {
    let minX = pageWidth;
    let minY = pageHeight;
    for (const a of titleAnchors) {
      if (a.bbox.x < minX) minX = a.bbox.x;
      if (a.bbox.y < minY) minY = a.bbox.y;
    }
    // Keep top padding tight (6pt) so dimensions sitting directly above the title block (e.g. 1087.05) stay captured.
    const left = Math.max(pageWidth * 0.36, minX - 28);
    const top = Math.max(pageHeight * 0.65, minY - 6);
    zones.push({
      x: left,
      y: top,
      width: pageWidth - left,
      height: pageHeight - top,
    });
  }

  // 1b. English ASME/ISO Title block & standard tolerance box in bottom-right quadrant
  const enTitleAnchors = spans.filter((s) => {
    const trimmed = s.str.trim();
    if (trimmed.length > 46) return false;
    if (s.bbox.x < pageWidth * 0.52 || s.bbox.y < pageHeight * 0.72) return false;
    return /^(?:DO\s+NOT\s+SCALE\s+DRAWING!?|ALL\s+UNITS\s+ARE\s+(?:MM|IN(?:CHES)?)|TOLERANCES?\s+EXCEPT\s+AS\s+NOTED|UNLESS\s+OTHERWISE\s+NOTED|THIRD\s+ANGLE\s+PROJECTION|FIRST\s+ANGLE\s+PROJECTION|INTERPRET\s+THIS\s+DRAWING\s+PER\b|REMOVE\s+BURRS\b|PART\s+NUMBER\s*:?|DRAWING\s+NO\.?\s*:?|DRAWN\s+BY\s*:?|CHECKED\s+BY\s*:?|APPROVED\s+BY\s*:?|DESIGNED\s+BY\s*:?|PROJ\.?\s*ENG\s*:?|WEIGHT\s*:?|VOLUME\s*:?|MATERIAL\s*:?|FINISH\s*:?|DESCRIPTION\s*:?|SCALE\s*:?|SHEET\s*:?|SIZE\s*:?|REV(?:ISION)?\s*:?)$/i.test(
      trimmed,
    );
  });
  if (enTitleAnchors.length >= 3) {
    let minX = pageWidth;
    let minY = pageHeight;
    for (const a of enTitleAnchors) {
      if (a.bbox.x < minX) minX = a.bbox.x;
      if (a.bbox.y < minY) minY = a.bbox.y;
    }
    const left = Math.max(pageWidth * 0.5, minX - 20);
    const top = Math.max(pageHeight * 0.7, minY - 6);
    zones.push({
      x: left,
      y: top,
      width: pageWidth - left,
      height: pageHeight - top,
    });
  }

  // 2. Revision history table: snap to exact vector grid lines when available, PLUS contiguous
  // text-row continuation (supports 4..15+ revision rows without hardcoded 16% page-height cutoff,
  // while tightly restricting horizontal bounds so neighboring views are never swallowed!).
  const revAnchors = spans.filter(
    (s) =>
      s.str.trim().length <= 32 &&
      s.bbox.y <= pageHeight * 0.18 &&
      (/变更记录|更改记录|修改记录|版本记录|修订记录|REVISION\s*HISTORY|ECO\s*HISTORY/i.test(s.str) ||
        (s.bbox.y <= pageHeight * 0.08 && /^REVISIONS?$/i.test(s.str.trim()))),
  );
  if (revAnchors.length) {
    const revAnchorUnion = unionRects(revAnchors.map((a) => a.bbox));
    const snappedRevBox = snapTableAnchorToVectorGrid(
      revAnchorUnion,
      hSegs,
      vSegs,
      pageHeight * 0.48,
    );
    if (snappedRevBox) {
      zones.push(snappedRevBox);
    }

    const revStartY = revAnchorUnion.y;
    const revMinX = revAnchorUnion.x;
    const revMaxX = revAnchorUnion.x + revAnchorUnion.width;
    const colMinX = snappedRevBox ? snappedRevBox.x : Math.max(0, revMinX - 180);
    const colMaxX = snappedRevBox
      ? snappedRevBox.x + snappedRevBox.width
      : Math.min(pageWidth, revMaxX + 260);

    // Find header + revision rows contiguously downward (up to 42% of page height)
    const revCandidates = spans
      .filter(
        (s) =>
          s.bbox.y >= revStartY - 4 &&
          s.bbox.y <= pageHeight * 0.42 &&
          s.bbox.x >= colMinX - 8 &&
          s.bbox.x <= colMaxX + 8 &&
          (/\d{1,4}[/-]\d{1,2}[/-]\d{1,4}/.test(s.str) ||
            /序号|修改内容|修改日期|版本|修改人|审核|初版|量产|公差调整|定位筋|DESCRIPTION|ZONE|REV\.?|DATE|ECN|CN\d/i.test(s.str)),
      )
      .sort((a, b) => a.bbox.y - b.bbox.y);

    const contiguousRows: VectorTextSpan[] = [];
    let lastRowBottom = revAnchorUnion.y + revAnchorUnion.height;
    for (const r of revCandidates) {
      if (r.bbox.y - lastRowBottom > 38) break;
      contiguousRows.push(r);
      if (r.bbox.y + r.bbox.height > lastRowBottom) {
        lastRowBottom = r.bbox.y + r.bbox.height;
      }
    }

    if (contiguousRows.length) {
      // Include all table cells on the same horizontal rows as our revision entries (e.g. version "02", "03")
      const rowLeft = Math.max(0, Math.min(revMinX, ...contiguousRows.map((r) => r.bbox.x)) - 22);
      const rowRight = Math.min(
        pageWidth,
        Math.max(revMaxX, ...contiguousRows.map((r) => r.bbox.x + r.bbox.width)) + 28,
      );
      const tableBottom = lastRowBottom + 8;
      zones.push({
        x: rowLeft,
        y: Math.max(0, revStartY - 12),
        width: Math.max(40, rowRight - rowLeft),
        height: Math.max(24, tableBottom - Math.max(0, revStartY - 12)),
      });
    } else if (!snappedRevBox) {
      const tableBottom = Math.min(pageHeight * 0.14, revAnchorUnion.y + revAnchorUnion.height + 34);
      const revZoneX = revMinX > pageWidth * 0.45 ? Math.max(0, revMinX - 24) : 0;
      const revZoneRight = revMinX > pageWidth * 0.45 ? pageWidth : Math.min(pageWidth, revMaxX + 180);
      zones.push({
        x: revZoneX,
        y: 0,
        width: Math.max(60, revZoneRight - revZoneX),
        height: tableBottom,
      });
    }
  }

  // 2b. Key Product Characteristics / Special Characteristic Legend Table
  // (e.g. "关键产品特性 / KEY PRODUCT CHARACTERISTICS" top-right box with ▼CC / ▽SC / TOTAL counts)
  const keyLegendAnchors = spans.filter(
    (s) =>
      s.str.trim().length <= 54 &&
      /关键产品特性|KEY\s+PRODUCT\s+CHARACTERISTICS|特殊特性一览|特殊特性符号|SPECIAL\s+CHARACTERISTICS/i.test(
        s.str,
      ),
  );
  for (const anchor of keyLegendAnchors) {
    const snappedLegend = snapTableAnchorToVectorGrid(
      anchor.bbox,
      hSegs,
      vSegs,
      pageHeight * 0.35,
    );
    if (snappedLegend) {
      zones.push(snappedLegend);
    } else {
      const legendSpans = spans.filter(
        (s) =>
          s.bbox.x >= anchor.bbox.x - 40 &&
          s.bbox.x <= anchor.bbox.x + Math.max(anchor.bbox.width + 40, 160) &&
          s.bbox.y >= anchor.bbox.y - 6 &&
          s.bbox.y <= anchor.bbox.y + 95,
      );
      if (legendSpans.length >= 2) {
        zones.push(expandRect(unionRects(legendSpans.map((s) => s.bbox)), 6));
      }
    }
  }

  // 2c. Controlled document red stamp box (e.g. "SANCO / 样品 / 有效期至 / 2027.06.12 / 受控文件")
  const stampAnchors = spans.filter(
    (s) => s.str.trim().length <= 20 && /^(?:受控文件|有效期至|受控章|文件受控)$/.test(s.str.trim()),
  );
  for (const anchor of stampAnchors) {
    const snappedStamp = snapTableAnchorToVectorGrid(
      { x: anchor.bbox.x - 30, y: anchor.bbox.y - 50, width: anchor.bbox.width + 60, height: anchor.bbox.height + 55 },
      hSegs,
      vSegs,
      120,
    );
    if (snappedStamp) {
      zones.push(snappedStamp);
    } else {
      zones.push(expandRect(anchor.bbox, 24));
    }
  }

  // 3. Multi-line Chinese & English technical / general note blocks
  // Supports "技术要求", "测试要求", "NOTES:", "NOTES CONT.:", "GENERAL NOTES:", "SPECIFICATIONS:",
  // PLUS unheaded numbered Chinese/English note blocks (e.g. "▼1、材质：... 2、外观要求 ... 9、...").
  const noteAnchors = spans.filter((s) => {
    const t = s.str.trim();
    if (t.length > 42) return false;
    if (/技术要求|测试要求|技术条件/.test(t)) return true;
    if (
      /^(?:GENERAL\s+|DRAWING\s+|ENGINEERING\s+|DESIGN\s+|SPECIFICATION\s+)?NOTES?(?:\s*\(?\s*CONT\.?(?:INUED)?\s*\)?)?\s*[:：]?$/i.test(
        t,
      )
    ) {
      return true;
    }
    if (/^(?:TECHNICAL\s+REQUIREMENTS?|SPECIFICATIONS?)\s*[:：]?$/i.test(t)) return true;
    if (
      s.bbox.x < pageWidth * 0.25 &&
      s.bbox.y > pageHeight * 0.45 &&
      s.bbox.y < pageHeight * 0.88 &&
      /^(?:要求[：:]?|测试[：:]?|术)$/.test(t)
    ) {
      return true;
    }
    return false;
  });

  // Fallback anchor for unheaded technical note blocks (e.g. starts directly with "▼1、材质：..." or "1、...")
  if (!noteAnchors.length) {
    const unheadedFirst = spans
      .filter(
        (s) =>
          s.orientation === 0 &&
          s.bbox.x < pageWidth * 0.28 &&
          s.bbox.y > pageHeight * 0.28 &&
          /^(?:[▽▼]\s*)?1\s*[、.．)]\s*(?:[\u4e00-\u9fa5]{2,}|[A-Za-z]{3,})/.test(s.str.trim()),
      )
      .sort((a, b) => a.bbox.y - b.bbox.y)[0];
    if (unheadedFirst) {
      noteAnchors.push(unheadedFirst);
    }
  }

  // Sort anchors left-to-right so multi-column notes ("NOTES:" + "NOTES CONT.:") don't overlap horizontally
  const sortedAnchors = [...noteAnchors].sort((a, b) => a.bbox.x - b.bbox.x || a.bbox.y - b.bbox.y);

  for (let ai = 0; ai < sortedAnchors.length; ai++) {
    const anchor = sortedAnchors[ai];
    const colLeft = Math.max(0, anchor.bbox.x - 20);
    // Stop column right edge before any sibling note column starting to the right at a similar y-band
    const nextColAnchor = sortedAnchors.find(
      (other) =>
        other !== anchor &&
        other.bbox.x > anchor.bbox.x + 80 &&
        Math.abs(other.bbox.y - anchor.bbox.y) < pageHeight * 0.25,
    );
    const colMaxRight = nextColAnchor
      ? Math.max(anchor.bbox.x + 60, nextColAnchor.bbox.x - 8)
      : Math.min(pageWidth, anchor.bbox.x + pageWidth * 0.46);

    // Anchor note lines to this column's left margin so an unrelated view caption far to the right
    // (e.g. "FLAT PATTERN, ALL DIMENSIONS ARE REFERENCE ONLY" 1,000pt right of "NOTES CONT.:")
    // is NEVER swallowed into the note exclusion zone!
    const colIndentMaxX = Math.min(
      colMaxRight,
      anchor.bbox.x + Math.max(96, anchor.bbox.height * 6.5),
    );
    const leftAlignedProse = spans
      .filter(
        (s) =>
          s.orientation === 0 &&
          s.bbox.x >= colLeft &&
          s.bbox.x <= colIndentMaxX &&
          s.bbox.y >= anchor.bbox.y - 3 &&
          isNoteProseText(s.str),
      )
      .sort((a, b) => a.bbox.y - b.bbox.y || a.bbox.x - b.bbox.x);

    if (leftAlignedProse.length >= 2) {
      // Follow consecutive note lines downward, stopping cleanly if a large vertical gap separates another view
      const avgH =
        leftAlignedProse.reduce((acc, s) => acc + s.bbox.height, 0) / leftAlignedProse.length;
      const maxRowGap = Math.max(26, avgH * 4.0);
      const contiguous: VectorTextSpan[] = [];
      let prevBottom = anchor.bbox.y + anchor.bbox.height;
      for (const s of leftAlignedProse) {
        if (s.bbox.y - prevBottom > maxRowGap) break;
        contiguous.push(s);
        if (s.bbox.y + s.bbox.height > prevBottom) {
          prevBottom = s.bbox.y + s.bbox.height;
        }
      }

      if (contiguous.length >= 2) {
        // Include immediate same-row inline continuations (e.g. split Chinese note spans) without jumping across empty view gaps
        const inlineContinuations: VectorTextSpan[] = [];
        const maxInlineGap = Math.max(70, avgH * 5.0);
        for (const rowSpan of contiguous) {
          const rcy = rowSpan.bbox.y + rowSpan.bbox.height / 2;
          let rowRight = rowSpan.bbox.x + rowSpan.bbox.width;
          const sameRowSpans = spans
            .filter(
              (s) =>
                s.orientation === 0 &&
                s !== rowSpan &&
                s.bbox.x >= rowSpan.bbox.x &&
                s.bbox.x <= colMaxRight &&
                Math.abs(s.bbox.y + s.bbox.height / 2 - rcy) <= Math.max(4, avgH * 0.65),
            )
            .sort((a, b) => a.bbox.x - b.bbox.x);
          for (const s of sameRowSpans) {
            if (s.bbox.x - rowRight <= maxInlineGap) {
              inlineContinuations.push(s);
              if (s.bbox.x + s.bbox.width > rowRight) rowRight = s.bbox.x + s.bbox.width;
            }
          }
        }

        const rectsToCover: Rect[] = [
          anchor.bbox,
          ...contiguous.map((p) => p.bbox),
          ...inlineContinuations.map((p) => p.bbox),
        ];

        // Also cover any inline GD&T frames or list bullets sitting on the exact same rows as the note prose
        // (e.g. "(6) UNLESS OTHERWISE SPECIFIED ALL SURFACE TOLERANCE: [⌓ | 1.0 | A | BⓂ | CⓂ]")
        const blockTop = Math.min(...rectsToCover.map((r) => r.y)) - 1.5;
        const blockBottom = Math.max(...rectsToCover.map((r) => r.y + r.height)) + 4;
        const blockMaxRight = Math.max(...rectsToCover.map((r) => r.x + r.width));

        for (const frame of structuredFrames) {
          const fcy = frame.bbox.y + frame.bbox.height / 2;
          if (fcy < blockTop - 4 || fcy > blockBottom + maxRowGap * 0.65) continue;
          if (frame.bbox.x < colLeft - 6 || frame.bbox.x > Math.min(colMaxRight + 90, blockMaxRight + 140)) {
            continue;
          }
          // Verify a prose line in this note block sits on the same (or immediately preceding wrapped) row
          const sharesProseRow = contiguous.some((p) => {
            const pcy = p.bbox.y + p.bbox.height / 2;
            const vertDist = Math.abs(pcy - fcy);
            const sameRow = vertDist <= Math.max(12, Math.max(p.bbox.height, frame.bbox.height) * 1.25);
            const wrappedBelow =
              fcy >= pcy &&
              fcy - pcy <= Math.max(20, Math.max(p.bbox.height, frame.bbox.height) * 2.2) &&
              frame.bbox.x <= p.bbox.x + p.bbox.width + 60;
            return (
              (sameRow || wrappedBelow) &&
              frame.bbox.x >= p.bbox.x - 10 &&
              frame.bbox.x <= p.bbox.x + p.bbox.width + 130
            );
          });
          if (sharesProseRow) {
            rectsToCover.push(frame.bbox);
          }
        }

        // Keep top padding tight (1.5pt) so dimensions sitting right above "NOTES:" (e.g. [176.94]) are NEVER swallowed!
        const noteUnion = unionRects(rectsToCover);
        zones.push({
          x: noteUnion.x - 5,
          y: noteUnion.y - 1.5,
          width: noteUnion.width + 11,
          height: noteUnion.height + 6.5,
        });
        continue;
      }
    }

    // Fragmented SHX / OCR prose fallback (e.g. mixed SHX strokes + TrueType fallback glyphs split across short spans)
    if (anchor.bbox.x < pageWidth * 0.25 && anchor.bbox.y > pageHeight * 0.45) {
      const fragProse = spans.filter(
        (s) =>
          s.bbox.x >= Math.max(0, colLeft - 14) &&
          s.bbox.x <= Math.min(pageWidth * 0.4, colMaxRight) &&
          s.bbox.y >= anchor.bbox.y - 10 &&
          /[\u4e00-\u9fa5]{2,}/.test(s.str),
      );
      if (fragProse.length >= 8) {
        const union = unionRects([anchor.bbox, ...fragProse.map((p) => p.bbox)]);
        zones.push({
          x: Math.max(0, union.x - 16),
          y: Math.max(pageHeight * 0.42, union.y - 12),
          width: Math.min(pageWidth * 0.42, union.width + 28),
          height: pageHeight - Math.max(pageHeight * 0.42, union.y - 12),
        });
      }
    }
  }

  // 4. Fallback for unheaded English/Chinese general tolerance note lines containing
  // "UNLESS OTHERWISE SPECIFIED" + inline GD&T frames (even if "NOTES:" header was cropped/missing)
  const uosSpans = spans.filter(
    (s) => s.orientation === 0 && /UNLESS\s+OTHERWISE\s+SPECIFIED/i.test(s.str),
  );
  for (const uos of uosSpans) {
    const rects: Rect[] = [uos.bbox];
    const ucy = uos.bbox.y + uos.bbox.height / 2;
    for (const frame of structuredFrames) {
      const fcy = frame.bbox.y + frame.bbox.height / 2;
      if (
        Math.abs(fcy - ucy) <= Math.max(14, frame.bbox.height * 1.6) &&
        frame.bbox.x >= uos.bbox.x - 10 &&
        frame.bbox.x <= uos.bbox.x + uos.bbox.width + 140
      ) {
        rects.push(frame.bbox);
      }
    }
    zones.push(expandRect(unionRects(rects), 5));
  }

  return zones;
}

function isExcludedFromAuto(
  rawText: string,
  bbox: Rect,
  pageWidth: number,
  pageHeight: number,
  zones: Rect[],
): boolean {
  // Border grid markers (1..8, A..F along outer ~3.8% margin of engineering drawing sheet)
  const marginX = Math.max(24, pageWidth * 0.038);
  const marginY = Math.max(20, pageHeight * 0.038);
  const cx = bbox.x + bbox.width / 2;
  const cy = bbox.y + bbox.height / 2;
  const nearEdge =
    cx < marginX || cx > pageWidth - marginX || cy < marginY || cy > pageHeight - marginY;
  if (nearEdge && /^\d{1,2}$/.test(rawText.trim())) {
    return true;
  }

  // Known non-dimension annotation captions
  if (/装配位置|图幅比例|标识内容|日期标识|二维码|定位柱|热铆柱|高温塑料/.test(rawText)) {
    return true;
  }

  // Inside detected title block, revision table, or technical requirements block
  for (const zone of zones) {
    if (rectContainsCenter(zone, bbox)) {
      return true;
    }
  }

  return false;
}

/**
 * Extracts vector text spans & dimension candidates from a single PDF.js page.
 */
export async function analyzePdfPageVector(
  page: PDFPageProxy,
  pageNumber: number,
  standard: ToleranceStandard,
  options: { gdtBlank?: boolean } = {},
): Promise<PageVectorAnalysis> {
  const viewport = page.getViewport({ scale: 1 });
  const viewportScale = Math.hypot(viewport.transform[0], viewport.transform[1]) || 1;
  const [textContent, geom] = await Promise.all([
    page.getTextContent(),
    extractPageVectorGeometry(page, viewport.transform, viewport.width, viewport.height),
  ]);

  const spans: VectorTextSpan[] = [];
  for (const item of textContent.items) {
    if (!('str' in item) || !item.str || !item.str.trim()) continue;
    const tx = multiplyMatrix(viewport.transform, item.transform);
    const lenX = Math.hypot(tx[0], tx[1]);
    const lenY = Math.hypot(tx[2], tx[3]);
    if (lenX < 0.5 && lenY < 0.5) continue;

    const ux = lenX > 0.001 ? tx[0] / lenX : 1;
    const uy = lenX > 0.001 ? tx[1] / lenX : 0;
    const vx = lenY > 0.001 ? tx[2] / lenY : -uy;
    const vy = lenY > 0.001 ? tx[3] / lenY : ux;
    const fontHeight = lenY || Math.abs(item.height * viewportScale) || lenX || 8;
    const advance =
      item.width > 0 ? item.width * viewportScale : Math.max(fontHeight * 0.5, item.str.length * fontHeight * 0.52);

    const fontFamily = textContent.styles?.[item.fontName]?.fontFamily;
    let realFontName = item.fontName;
    try {
      if (page.commonObjs && page.commonObjs.has(item.fontName)) {
        const fontObj = page.commonObjs.get(item.fontName) as { name?: string } | undefined;
        if (fontObj?.name) realFontName = fontObj.name;
      }
    } catch {
      // Ignore font object lookup failures
    }

    const decodedStr = isGdtFontName(realFontName, fontFamily)
      ? decodeCadGdtFontText(item.str)
      : item.str;

    const span: VectorTextSpan = {
      str: decodedStr,
      ox: tx[4],
      oy: tx[5],
      ux,
      uy,
      vx,
      vy,
      orientation: quantizeOrientation(ux, uy),
      advance,
      fontHeight,
      fontFamily,
      bbox: { x: 0, y: 0, width: 1, height: 1 },
    };
    span.bbox = spanSubRect(span, 0, 1);
    spans.push(span);
  }

  const allCandidates = buildVectorDimensionCandidates(
    pageNumber,
    viewport.width,
    viewport.height,
    spans,
    geom.frames,
    standard,
    {
      gdtBlank: options.gdtBlank,
      smallPrimitives: geom.smallPrimitives,
      hSegs: geom.hSegs,
      vSegs: geom.vSegs,
    },
  );
  const autoCandidates = allCandidates.filter((c) => !c.excludedFromAuto);
  const digitTextItemCount = spans.filter((s) => /\d/.test(normalizeAsciiDigits(s.str))).length;

  // Collect non-dimension text boxes (THRU, SLOT, TYP, 0, A, 1:10, view labels, captions)
  // so auto-placed balloons never sit on top of drawing annotations.
  const nonDimensionTextBoxes: Rect[] = [];
  for (const s of spans) {
    if (s.bbox.width > viewport.width * 0.35 || s.bbox.height > 64) continue;
    const insideAuto = autoCandidates.some((c) => rectContainsCenter(expandRect(c.highlightBbox, 1.5), s.bbox));
    if (!insideAuto) {
      nonDimensionTextBoxes.push(expandRect(s.bbox, 1.0));
    }
  }

  return {
    pageNumber,
    width: viewport.width,
    height: viewport.height,
    textItemCount: spans.length,
    digitTextItemCount,
    // Guard against AutoCAD SHX / semi-outlined PDFs that contain scattered TrueType CJK
    // fallback glyphs while all digits/dimensions are stroked vector paths (digitTextItemCount === 0).
    isVectorPage: spans.length >= 3 && (digitTextItemCount >= 2 || allCandidates.length > 0),
    allCandidates,
    autoCandidates,
    nonDimensionTextBoxes,
    ...(geom.inkGrid ? { inkGrid: geom.inkGrid } : {}),
  };
}

export interface NativeRegionExtractResult {
  candidates: VectorDimensionCandidate[];
  rawText: string;
  textBbox: Rect | null;
  spanCount: number;
}

/**
 * Extracts exact native PDF vector text spans & vector primitives (± / Ø / ▽ / ▼ / GD&T frames)
 * inside a user-dragged marquee region. Unlike full-page auto-recognition, NO auto-exclusion zones
 * are applied so dimensions or text callouts inside tables, notes, or margins are always preserved.
 */
export async function extractNativeVectorInRegion(
  page: PDFPageProxy,
  pageNumber: number,
  region: Rect,
  standard: ToleranceStandard,
  options: { gdtBlank?: boolean } = {},
): Promise<NativeRegionExtractResult> {
  const viewport = page.getViewport({ scale: 1 });
  const viewportScale = Math.hypot(viewport.transform[0], viewport.transform[1]) || 1;
  const [textContent, geom] = await Promise.all([
    page.getTextContent(),
    extractPageVectorGeometry(page, viewport.transform, viewport.width, viewport.height),
  ]);

  const allSpans: VectorTextSpan[] = [];
  for (const item of textContent.items) {
    if (!('str' in item) || !item.str || !item.str.trim()) continue;
    const tx = multiplyMatrix(viewport.transform, item.transform);
    const lenX = Math.hypot(tx[0], tx[1]);
    const lenY = Math.hypot(tx[2], tx[3]);
    if (lenX < 0.5 && lenY < 0.5) continue;

    const ux = lenX > 0.001 ? tx[0] / lenX : 1;
    const uy = lenX > 0.001 ? tx[1] / lenX : 0;
    const vx = lenY > 0.001 ? tx[2] / lenY : -uy;
    const vy = lenY > 0.001 ? tx[3] / lenY : ux;
    const fontHeight = lenY || Math.abs(item.height * viewportScale) || lenX || 8;
    const advance =
      item.width > 0 ? item.width * viewportScale : Math.max(fontHeight * 0.5, item.str.length * fontHeight * 0.52);

    const fontFamily = textContent.styles?.[item.fontName]?.fontFamily;
    let realFontName = item.fontName;
    try {
      if (page.commonObjs && page.commonObjs.has(item.fontName)) {
        const fontObj = page.commonObjs.get(item.fontName) as { name?: string } | undefined;
        if (fontObj?.name) realFontName = fontObj.name;
      }
    } catch {
      // Ignore font lookup failures
    }

    const decodedStr = isGdtFontName(realFontName, fontFamily)
      ? decodeCadGdtFontText(item.str)
      : item.str;

    const span: VectorTextSpan = {
      str: decodedStr,
      ox: tx[4],
      oy: tx[5],
      ux,
      uy,
      vx,
      vy,
      orientation: quantizeOrientation(ux, uy),
      advance,
      fontHeight,
      fontFamily,
      bbox: { x: 0, y: 0, width: 1, height: 1 },
    };
    span.bbox = spanSubRect(span, 0, 1);
    allSpans.push(span);
  }

  const paddedRegion = expandRect(region, 3);
  const overlapRatio = (a: Rect, b: Rect): number => {
    const ix1 = Math.max(a.x, b.x);
    const iy1 = Math.max(a.y, b.y);
    const ix2 = Math.min(a.x + a.width, b.x + b.width);
    const iy2 = Math.min(a.y + a.height, b.y + b.height);
    if (ix2 <= ix1 || iy2 <= iy1) return 0;
    return ((ix2 - ix1) * (iy2 - iy1)) / Math.max(1, a.width * a.height);
  };

  const selectedIndices = new Set<number>();
  for (let i = 0; i < allSpans.length; i++) {
    const sb = allSpans[i].bbox;
    if (rectContainsCenter(paddedRegion, sb) || overlapRatio(sb, paddedRegion) >= 0.45) {
      selectedIndices.add(i);
    }
  }

  if (selectedIndices.size === 0) {
    return { candidates: [], rawText: '', textBbox: null, spanCount: 0 };
  }

  // Pull in immediate tolerance/prefix mates (e.g. "+0.1" / "-0.25" / "±0.2" / "▽") clipped just
  // outside the user's marquee border so partial drags around stacked tolerances still parse cleanly!
  const seedList = [...selectedIndices].map((idx) => allSpans[idx]);
  for (let i = 0; i < allSpans.length; i++) {
    if (selectedIndices.has(i)) continue;
    const sp = allSpans[i];
    const t = sp.str.trim();
    if (!isSignedToleranceToken(t) && !/^[±▽▼]|^[\[【〔〖]\d{1,3}[\]】〕〗]$/.test(t)) continue;
    const nearSeed = seedList.some((seed) => {
      if (seed.orientation !== sp.orientation) return false;
      const dist = pointToRectDistance(
        sp.bbox.x + sp.bbox.width / 2,
        sp.bbox.y + sp.bbox.height / 2,
        seed.bbox,
      );
      return dist <= Math.max(seed.fontHeight, sp.fontHeight) * 2.2;
    });
    if (nearSeed) selectedIndices.add(i);
  }

  const regionSpans = [...selectedIndices].map((idx) => allSpans[idx]);
  const regionFrames = geom.frames.filter(
    (f) => rectContainsCenter(paddedRegion, f.bbox) || overlapRatio(f.bbox, paddedRegion) >= 0.45,
  );
  const primBox = expandRect(region, 24);
  const regionPrims = geom.smallPrimitives.filter((p) =>
    rectsIntersect({ x: p.x, y: p.y, width: Math.max(0.5, p.x2 - p.x), height: Math.max(0.5, p.y2 - p.y) }, primBox),
  );

  const candidates = buildVectorDimensionCandidates(
    pageNumber,
    viewport.width,
    viewport.height,
    regionSpans,
    regionFrames,
    standard,
    {
      gdtBlank: options.gdtBlank,
      smallPrimitives: regionPrims,
    },
  ).map((c) => ({ ...c, excludedFromAuto: false }));

  // Build cleanly ordered raw text for non-numeric inspection callouts (e.g. "刻章区域", technical notes)
  const orderedSpans = sortItemsByReadingOrder(regionSpans, (s) => s.bbox);
  let rawText = '';
  for (let i = 0; i < orderedSpans.length; i++) {
    const s = orderedSpans[i].str.trim();
    if (!s) continue;
    if (rawText) {
      const prev = orderedSpans[i - 1];
      const cur = orderedSpans[i];
      const sameLine =
        Math.abs(prev.bbox.y + prev.bbox.height / 2 - (cur.bbox.y + cur.bbox.height / 2)) <=
        Math.max(prev.fontHeight, cur.fontHeight) * 0.65;
      const gap = cur.bbox.x - (prev.bbox.x + prev.bbox.width);
      const isCjkJoin = /[\u4e00-\u9fa5]$/.test(rawText) && /^[\u4e00-\u9fa5]/.test(s);
      rawText += sameLine && (isCjkJoin || gap <= Math.max(prev.fontHeight, cur.fontHeight) * 0.35) ? s : ` ${s}`;
    } else {
      rawText = s;
    }
  }

  return {
    candidates,
    rawText: rawText.trim(),
    textBbox: unionRects(regionSpans.map((s) => s.bbox)),
    spanCount: regionSpans.length,
  };
}

/**
 * Shortest Euclidean distance from point (x, y) to the edge of rectangle r (0 if inside).
 */
export function pointToRectDistance(x: number, y: number, r: Rect): number {
  const dx = Math.max(r.x - x, 0, x - (r.x + r.width));
  const dy = Math.max(r.y - y, 0, y - (r.y + r.height));
  return Math.hypot(dx, dy);
}

function sameBbox(a: Rect, b: Rect): boolean {
  return (
    Math.abs(a.x - b.x) < 2 &&
    Math.abs(a.y - b.y) < 2 &&
    Math.abs(a.width - b.width) < 2 &&
    Math.abs(a.height - b.height) < 2
  );
}

/**
 * Scores how well a balloon at (mx, my) matches a dimension candidate.
 * Lower score = better match. Favors closest edge & clean alignment along the dimension's axis.
 */
function scoreMarkerCandidatePair(
  mx: number,
  my: number,
  c: VectorDimensionCandidate,
): { edgeDist: number; score: number } {
  const b = c.highlightBbox;
  const edgeDist = pointToRectDistance(mx, my, b);
  const cx = b.x + b.width / 2;
  const cy = b.y + b.height / 2;
  const centerDist = Math.hypot(mx - cx, my - cy);

  // Check if balloon aligns cleanly with the dimension's primary band (e.g. right/left of horizontal text,
  // or directly above/below vertical text). Anything outside the text band's half-thickness pays a strong
  // cross-axis penalty so stacked rows (like 83.71 / 30 / 13.39) cleanly bind to their own row!
  const isVertical = c.orientation === 90 || c.orientation === 270;
  let crossAxisPenalty = 0;
  if (isVertical) {
    const dx = Math.abs(mx - cx);
    const halfW = b.width * 0.5;
    if (dx > halfW) crossAxisPenalty = (dx - halfW) * 3.2;
  } else {
    const dy = Math.abs(my - cy);
    const halfH = b.height * 0.5;
    if (dy > halfH) crossAxisPenalty = (dy - halfH) * 3.2;
  }

  const score =
    edgeDist * 3.0 +
    crossAxisPenalty +
    centerDist * 0.12 +
    (c.excludedFromAuto ? 12 : 0);
  return { edgeDist, score };
}

/**
 * Finds the best vector dimension candidate near a user click / balloon placement point.
 * When `claimedBboxes` is provided, already-bound candidates are penalized so adjacent balloons
 * naturally bind to distinct dimensions instead of duplicating the same one.
 */
export function findNearestDimensionCandidate(
  candidates: VectorDimensionCandidate[],
  x: number,
  y: number,
  maxDistancePt = 38,
  claimedBboxes?: Rect[],
): VectorDimensionCandidate | null {
  let best: VectorDimensionCandidate | null = null;
  let bestScore = Infinity;

  for (const c of candidates) {
    const { edgeDist, score: baseScore } = scoreMarkerCandidatePair(x, y, c);
    if (edgeDist > maxDistancePt) continue;
    const isClaimed = claimedBboxes?.some((cb) => sameBbox(cb, c.highlightBbox)) ?? false;
    const score = baseScore + (isClaimed ? 60 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

/**
 * Globally optimal greedy 1-to-1 exclusive matching between existing markers on a page and
 * detected dimension candidates. Guarantees two adjacent balloons NEVER steal the same dimension.
 */
export function bindMarkersToCandidatesExclusive(
  pageMarkers: Marker[],
  candidates: VectorDimensionCandidate[],
  maxDistancePt = 52,
): Map<string, VectorDimensionCandidate> {
  const pairScores = new Map<string, number>();
  const pairs: Array<{ markerId: string; candIdx: number; score: number }> = [];

  for (const m of pageMarkers) {
    for (let ci = 0; ci < candidates.length; ci++) {
      const c = candidates[ci];
      const { edgeDist, score } = scoreMarkerCandidatePair(m.x, m.y, c);
      if (edgeDist <= maxDistancePt) {
        pairScores.set(`${m.id}::${ci}`, score);
        pairs.push({ markerId: m.id, candIdx: ci, score });
      }
    }
  }

  pairs.sort((a, b) => a.score - b.score);

  const assignIdx = new Map<string, number>();
  const usedCandidates = new Set<number>();

  for (const p of pairs) {
    if (assignIdx.has(p.markerId) || usedCandidates.has(p.candIdx)) continue;
    assignIdx.set(p.markerId, p.candIdx);
    usedCandidates.add(p.candIdx);
  }

  // 2-opt swap refinement to ensure globally optimal minimum-cost 1-to-1 assignment
  const assignedIds = [...assignIdx.keys()];
  for (let pass = 0; pass < 6; pass++) {
    let improved = false;
    for (let i = 0; i < assignedIds.length; i++) {
      for (let j = i + 1; j < assignedIds.length; j++) {
        const m1 = assignedIds[i];
        const m2 = assignedIds[j];
        const c1 = assignIdx.get(m1)!;
        const c2 = assignIdx.get(m2)!;
        const curCost = (pairScores.get(`${m1}::${c1}`) ?? Infinity) + (pairScores.get(`${m2}::${c2}`) ?? Infinity);
        const swap1 = pairScores.get(`${m1}::${c2}`);
        const swap2 = pairScores.get(`${m2}::${c1}`);
        if (swap1 !== undefined && swap2 !== undefined && swap1 + swap2 + 0.01 < curCost) {
          assignIdx.set(m1, c2);
          assignIdx.set(m2, c1);
          improved = true;
        }
      }
    }
    if (!improved) break;
  }

  const matched = new Map<string, VectorDimensionCandidate>();
  assignIdx.forEach((ci, markerId) => matched.set(markerId, candidates[ci]));
  return matched;
}

/**
 * Converts OCR text boxes (from Phase 2 RapidOCR) into VectorTextSpan[] so they can reuse
 * the exact same clustering, tolerance rule engine, highlight bbox, and auto-balloon pipeline.
 */
export function ocrBoxesToTextSpans(
  boxes: Array<{ text: string; bbox: Rect; angleDeg?: number }>,
): VectorTextSpan[] {
  const spans: VectorTextSpan[] = [];
  for (const b of boxes) {
    const str = b.text.trim();
    if (!str) continue;
    const isVert =
      b.angleDeg === 90 ||
      b.angleDeg === 270 ||
      b.angleDeg === -90 ||
      (b.angleDeg === undefined && b.bbox.height > b.bbox.width * 1.35 && str.length >= 2);
    if (isVert) {
      spans.push({
        str,
        ox: b.bbox.x + b.bbox.width * 0.85,
        oy: b.bbox.y + b.bbox.height,
        ux: 0,
        uy: -1,
        vx: -1,
        vy: 0,
        orientation: 270,
        advance: b.bbox.height,
        fontHeight: Math.max(5, b.bbox.width),
        fromOcr: true,
        bbox: { ...b.bbox },
      });
    } else {
      spans.push({
        str,
        ox: b.bbox.x,
        oy: b.bbox.y + b.bbox.height * 0.85,
        ux: 1,
        uy: 0,
        vx: 0,
        vy: -1,
        orientation: 0,
        advance: b.bbox.width,
        fontHeight: Math.max(5, b.bbox.height),
        fromOcr: true,
        bbox: { ...b.bbox },
      });
    }
  }
  return spans;
}

/**
 * Estimates the rendered companion dimension callout tag size for layout clearance.
 */
function estimateCompanionTagSize(c: VectorDimensionCandidate, circleSize: number): { width: number; height: number } {
  const circlePt = Math.max(6, circleSize > 0 ? circleSize : 12);
  const fontPt = Math.max(4.2, circlePt * 0.48);
  const height = Math.max(6.5, circlePt * 0.88);
  const padX = Math.max(1.8, circlePt * 0.22);
  const nom = c.dimension.nominal !== null ? String(c.dimension.nominal) : '0';
  const tp = c.dimension.tolPlus;
  const tm = c.dimension.tolMinus;
  const isGdt = c.dimension.sourceKind === 'gdt';
  const prefixExtra = isGdt
    ? 2.2 + (c.dimension.gdtDiameterZone ? 1 : 0) + (c.dimension.gdtDatum ? c.dimension.gdtDatum.length + 1 : 0)
    : (c.dimension.featureSymbol?.length ?? 0);
  const tolStr = isGdt
    ? ` 0/-${tm ?? nom}`
    : tp !== null && tm !== null && tp === tm
      ? ` ±${tp}`
      : tp !== null || tm !== null
        ? ` +${tp ?? 0}/-${tm ?? 0}`
        : '';
  const textLen = prefixExtra + nom.length + tolStr.length;
  const width = textLen * 0.56 * fontPt + padX * 2 + 2;
  return { width, height };
}

/**
 * Computes compact, neatly aligned, non-overlapping balloon marker positions for auto-detected
 * dimension candidates. Keeps balloons close to their dimension text with short orthogonal
 * leader lines, aligns ordinate rows/columns onto a single clean outward rail, avoids part-body
 * geometry and non-dimension labels (THRU/SLOT/TYP/0/A), and prevents leader crossings.
 */
export function buildAutoBalloonMarkers(
  candidates: VectorDimensionCandidate[],
  pageWidth: number,
  pageHeight: number,
  style: MarkerStyle,
  startNumber: number,
  existingMarkersOnPage: Marker[],
  createId: () => string,
  layoutOptions: AutoBalloonLayoutOptions = {},
): Marker[] {
  if (!candidates.length) return [];

  // Sort candidates strictly in natural engineering reading order:
  // top-to-bottom visual rows (adaptive sweep-line clustering without fixed 26pt cutoff artifacts),
  // and left-to-right within each visual row (with stacked same-column pairs top-to-bottom).
  const ordered = sortItemsByReadingOrder(candidates, (c) => c.highlightBbox);

  const effectiveStyle: MarkerStyle = style;
  const radius = Math.max(5, effectiveStyle.size / 2);
  const minBalloonGap = Math.max(1.8, Math.min(3.5, radius * 0.28));
  const minCenterGap = radius * 2 + minBalloonGap;
  const baseGap = Math.max(2.4, Math.min(4.8, radius * 0.4));
  const baseDist = radius + baseGap;
  const tagGap = Math.max(1.8, effectiveStyle.size * 0.16);
  const reserveTagSpace = Boolean(layoutOptions.reserveTagSpace);
  const textObstacles = layoutOptions.textObstacles ?? [];
  const inkGrid = layoutOptions.inkGrid;

  const fixedExisting = existingMarkersOnPage.map((m) => ({
    x: m.x,
    y: m.y,
    r: Math.max(5, m.size / 2),
    bbox: m.dimension?.bbox ? expandRect(m.dimension.bbox, 1) : null,
    leader: m.dimension?.bbox
      ? computeLeaderLineSegment(m.x, m.y, Math.max(5, m.size / 2), m.dimension.bbox)
      : null,
  }));

  const captureBoxes = ordered.map((c) => expandRect(c.highlightBbox, 1.0));
  const fullBoxes = ordered.map((c) => expandRect(c.fullBbox, 1.2));
  const existingBoxes = fixedExisting
    .map((e) => e.bbox)
    .filter((b): b is Rect => b !== null);

  // Compute global dimension centroid as fallback outward heuristic
  const allCx = ordered.reduce((s, c) => s + c.highlightBbox.x + c.highlightBbox.width / 2, 0) / ordered.length;
  const allCy = ordered.reduce((s, c) => s + c.highlightBbox.y + c.highlightBbox.height / 2, 0) / ordered.length;

  // Helper to score local congestion (drawing ink + non-dimension text + sibling boxes + bounds)
  const scoreSpotCongestion = (px: number, py: number, selfIdx: number): number => {
    let score = 0;
    if (px < radius + 3 || px > pageWidth - radius - 3 || py < radius + 3 || py > pageHeight - radius - 3) {
      score += 200;
    }
    const cr: Rect = {
      x: px - radius - 1.0,
      y: py - radius - 1.0,
      width: (radius + 1.0) * 2,
      height: (radius + 1.0) * 2,
    };
    if (inkGrid) {
      score += sampleInkGridDensity(inkGrid, cr) * 55;
    }
    for (const tb of textObstacles) {
      if (rectsIntersect(cr, tb)) score += 90;
    }
    for (let oi = 0; oi < fullBoxes.length; oi++) {
      if (oi === selfIdx) continue;
      if (rectsIntersect(cr, fullBoxes[oi])) score += 160;
    }
    return score;
  };

  // Detect aligned dimension groups so ordinate ladders, paired rows & vertical stacks place ALL
  // balloons cleanly on ONE consistent outward rail instead of zigzagging or drifting off-axis!
  type GroupSidePref = {
    side: 'up' | 'dn' | 'lt' | 'rt';
    railCoord: number;
  };
  const groupPrefs = new Map<number, GroupSidePref>();

  // A. Horizontal rows of vertical dimensions (ordinate ladders AND aligned pairs like 12 / 61)
  {
    const vertIndices: number[] = [];
    for (let i = 0; i < ordered.length; i++) {
      if (ordered[i].orientation === 90 || ordered[i].orientation === 270) vertIndices.push(i);
    }
    const rowVisited = new Uint8Array(ordered.length);
    for (const seed of vertIndices) {
      if (rowVisited[seed]) continue;
      const sb = ordered[seed].highlightBbox;
      const scy = sb.y + sb.height / 2;
      const members = vertIndices
        .filter((idx) => {
          if (rowVisited[idx]) return false;
          const b = ordered[idx].highlightBbox;
          const cy = b.y + b.height / 2;
          return (
            Math.abs(cy - scy) <= Math.max(11, Math.min(sb.height, b.height) * 0.65) ||
            Math.abs(b.y - sb.y) <= 8 ||
            Math.abs(b.y + b.height - (sb.y + sb.height)) <= 8
          );
        })
        .sort((a, b) => ordered[a].highlightBbox.x - ordered[b].highlightBbox.x);

      // Split into horizontally contiguous runs (cap at 105pt so separate views aren't bridged at large sizes)
      const maxXGap = Math.min(105, Math.max(88, radius * 13));
      let run: number[] = [];
      const flushRun = () => {
        if (run.length >= 2) {
          // For 2-element pairs, require compatible box heights so unrelated tall/short dims across
          // different views are not forcefully locked to a single top/bottom rail.
          const heights = run.map((idx) => ordered[idx].highlightBbox.height);
          const pairHeightCompatible =
            run.length >= 3 || Math.max(...heights) <= Math.min(...heights) * 1.65;

          if (pairHeightCompatible) {
            const rowTop = Math.min(
              ...run.map((idx) => Math.min(ordered[idx].highlightBbox.y, ordered[idx].fullBbox.y)),
            );
            const rowBot = Math.max(
              ...run.map((idx) =>
                Math.max(
                  ordered[idx].highlightBbox.y + ordered[idx].highlightBbox.height,
                  ordered[idx].fullBbox.y + ordered[idx].fullBbox.height,
                ),
              ),
            );
            const railUp = rowTop - baseDist;
            const railDn = rowBot + baseDist;
            let scoreUp = 0;
            let scoreDn = 0;
            for (const idx of run) {
              const b = ordered[idx].highlightBbox;
              const cx = b.x + b.width / 2;
              // Sample BOTH Tier 0 and slightly further out so thin whitespace before part body doesn't mislead
              scoreUp +=
                scoreSpotCongestion(cx, railUp, idx) +
                scoreSpotCongestion(cx, railUp - radius * 1.4, idx) * 0.55;
              scoreDn +=
                scoreSpotCongestion(cx, railDn, idx) +
                scoreSpotCongestion(cx, railDn + radius * 1.4, idx) * 0.55;
            }
            const minAvgCongestion = Math.min(scoreUp, scoreDn) / run.length;
            // For 2-element pairs, only lock a shared top/bottom rail if at least one side is reasonably clear
            if (run.length >= 3 || minAvgCongestion < 70) {
              for (const idx of run) rowVisited[idx] = 1;
              // Gentle outward bias from overall page dimension centroid
              const rowMidY = (rowTop + rowBot) / 2;
              if (rowMidY < allCy - 12) scoreUp -= run.length * 8;
              else if (rowMidY > allCy + 12) scoreDn -= run.length * 8;

              const bestSide: 'up' | 'dn' = scoreUp <= scoreDn ? 'up' : 'dn';
              const railCoord = bestSide === 'up' ? railUp : railDn;
              for (const idx of run) {
                groupPrefs.set(idx, { side: bestSide, railCoord });
              }
            }
          }
        }
        run = [];
      };
      for (const idx of members) {
        if (!run.length) {
          run.push(idx);
        } else {
          const prevB = ordered[run[run.length - 1]].highlightBbox;
          const curB = ordered[idx].highlightBbox;
          if (curB.x - (prevB.x + prevB.width) <= maxXGap) {
            run.push(idx);
          } else {
            flushRun();
            run.push(idx);
          }
        }
      }
      flushRun();
    }
  }

  // B. Vertical stacks of horizontal dimensions (ordinate columns AND stacked pairs like 7/5 or ▽71/▽49)
  {
    const horizIndices: number[] = [];
    for (let i = 0; i < ordered.length; i++) {
      if (ordered[i].orientation === 0 || ordered[i].orientation === 180) horizIndices.push(i);
    }
    const colVisited = new Uint8Array(ordered.length);
    const xAlignTol = Math.max(18, radius * 2.4);
    const maxYGap = Math.max(26, radius * 3.6);
    for (const seed of horizIndices) {
      if (colVisited[seed]) continue;
      const sb = ordered[seed].highlightBbox;
      const sLeft = sb.x;
      const sRight = sb.x + sb.width;
      const members = horizIndices
        .filter((idx) => {
          if (colVisited[idx]) return false;
          const b = ordered[idx].highlightBbox;
          return (
            Math.abs(b.x + b.width - sRight) <= xAlignTol ||
            Math.abs(b.x - sLeft) <= xAlignTol
          );
        })
        .sort((a, b) => ordered[a].highlightBbox.y - ordered[b].highlightBbox.y);

      let run: number[] = [];
      const flushRun = () => {
        if (run.length >= 2) {
          // Use combined union of highlightBbox and fullBbox so leading prefixes (▽/▼/【3】)
          // and trailing suffixes (THRU/SLOT) are cleanly cleared by the shared column rail.
          const colLeft = Math.min(
            ...run.map((idx) => Math.min(ordered[idx].highlightBbox.x, ordered[idx].fullBbox.x)),
          );
          const colRight = Math.max(
            ...run.map((idx) =>
              Math.max(
                ordered[idx].highlightBbox.x + ordered[idx].highlightBbox.width,
                ordered[idx].fullBbox.x + ordered[idx].fullBbox.width,
              ),
            ),
          );
          const railLt = colLeft - baseDist;
          const railRt = colRight + baseDist;
          let scoreLt = 0;
          let scoreRt = 0;
          for (const idx of run) {
            const b = ordered[idx].highlightBbox;
            const cy = b.y + b.height / 2;
            scoreLt +=
              scoreSpotCongestion(railLt, cy, idx) +
              scoreSpotCongestion(railLt - minCenterGap, cy, idx) * 0.65;
            scoreRt +=
              scoreSpotCongestion(railRt, cy, idx) +
              scoreSpotCongestion(railRt + minCenterGap, cy, idx) * 0.65;
          }
          const minAvgCongestion = Math.min(scoreLt, scoreRt) / run.length;
          if (run.length >= 3 || minAvgCongestion < 145) {
            for (const idx of run) colVisited[idx] = 1;
            const colMidX = (colLeft + colRight) / 2;
            if (colMidX < allCx - 16) scoreLt -= run.length * 8;
            else if (colMidX > allCx + 16) scoreRt -= run.length * 8;
            // Subtle tie-breaker favoring LEFT (natural balloon-then-dimension reading order)
            scoreLt -= run.length * 2;

            const bestSide: 'lt' | 'rt' = scoreLt <= scoreRt ? 'lt' : 'rt';
            const railCoord = bestSide === 'lt' ? railLt : railRt;
            for (const idx of run) {
              groupPrefs.set(idx, { side: bestSide, railCoord });
            }
          }
        }
        run = [];
      };
      for (const idx of members) {
        if (!run.length) {
          run.push(idx);
        } else {
          const prevB = ordered[run[run.length - 1]].highlightBbox;
          const curB = ordered[idx].highlightBbox;
          const yGap = curB.y - (prevB.y + prevB.height);
          const widthRatio = Math.max(prevB.width, curB.width) / Math.max(1, Math.min(prevB.width, curB.width));
          // Don't chain a distant, much-wider/narrower dimension (e.g. 28.50 above 7/5) onto a
          // tight narrow stack — its wider edge would pull the shared rail far away from the stack.
          const compatibleStackStep =
            yGap <= maxYGap && !(yGap > Math.max(14, radius * 2.0) && widthRatio > 1.8);
          if (compatibleStackStep) {
            run.push(idx);
          } else {
            flushRun();
            run.push(idx);
          }
        }
      }
      flushRun();
    }
  }

  const placed: Array<{
    x: number;
    y: number;
    r: number;
    candIdx: number;
    axis: 'h' | 'v';
    side: 'up' | 'dn' | 'lt' | 'rt';
    leader: LeaderLineSegment | null;
    tagRect: Rect | null;
  }> = [];

  const result: Marker[] = [];
  let num = startNumber;

  for (let ci = 0; ci < ordered.length; ci++) {
    const c = ordered[ci];
    const b = c.highlightBbox;
    const fb = c.fullBbox;
    const cx = b.x + b.width / 2;
    const cy = b.y + b.height / 2;
    const isVertical = c.orientation === 90 || c.orientation === 270;
    const halfW = b.width / 2;
    const halfH = b.height / 2;
    const pref = groupPrefs.get(ci);
    const tagSz = reserveTagSpace ? estimateCompanionTagSize(c, effectiveStyle.size) : null;

    // Local neighborhood centroid for subtle outward tie-breaking on standalone dimensions
    let localSumX = 0;
    let localCount = 0;
    for (let oi = 0; oi < ordered.length; oi++) {
      const ob = ordered[oi].highlightBbox;
      const ocx = ob.x + ob.width / 2;
      const ocy = ob.y + ob.height / 2;
      if (Math.abs(ocy - cy) <= 170 && Math.abs(ocx - cx) <= 240) {
        localSumX += ocx;
        localCount++;
      }
    }
    const localCx = localCount >= 2 ? localSumX / localCount : allCx;

    // Build strictly orthogonal (90° perpendicular) probe positions tightly hugging the dimension box.
    // Compact distance tiers guarantee leaders stay short (<= ~2x balloon size) and NEVER shoot far away.
    const probes: Array<{
      x: number;
      y: number;
      tier: number;
      axis: 'h' | 'v';
      side: 'up' | 'dn' | 'lt' | 'rt';
      alignedRail?: boolean;
    }> = [];
    const distSteps = [0, radius * 1.15, minCenterGap, minCenterGap + radius * 1.15];

    // If this candidate belongs to an aligned ordinate row or vertical stack, offer its shared outward
    // rail (Tier 0, tight stagger Tier 0.9, and 2-column Tier 1.4) first so sibling balloons line up neatly!
    if (pref) {
      if (pref.side === 'up' || pref.side === 'dn') {
        const sign = pref.side === 'up' ? -1 : 1;
        probes.push({ x: cx, y: pref.railCoord, tier: 0, axis: 'v', side: pref.side, alignedRail: true });
        probes.push({
          x: cx,
          y: pref.railCoord + sign * (minCenterGap * 0.78),
          tier: 0.9,
          axis: 'v',
          side: pref.side,
          alignedRail: true,
        });
        probes.push({
          x: cx,
          y: pref.railCoord + sign * minCenterGap,
          tier: 1.4,
          axis: 'v',
          side: pref.side,
          alignedRail: true,
        });
      } else {
        const sign = pref.side === 'lt' ? -1 : 1;
        probes.push({ x: pref.railCoord, y: cy, tier: 0, axis: 'h', side: pref.side, alignedRail: true });
        probes.push({
          x: pref.railCoord + sign * (minCenterGap * 0.78),
          y: cy,
          tier: 0.9,
          axis: 'h',
          side: pref.side,
          alignedRail: true,
        });
        probes.push({
          x: pref.railCoord + sign * minCenterGap,
          y: cy,
          tier: 1.4,
          axis: 'h',
          side: pref.side,
          alignedRail: true,
        });
      }
    }

    // Optional in-band anchor offsets along the box edge (still 100% strictly perpendicular!).
    // Center anchor (ai === 0) is strongly preferred; 25%/75% offsets carry a substantial penalty
    // so balloons NEVER drift off-center due to tiny ink speckles — only when center is truly blocked.
    const hEdgeAnchors: number[] =
      b.width >= 18
        ? [cx, b.x + b.width * 0.25, b.x + b.width * 0.75]
        : [cx];
    const vEdgeAnchors: number[] =
      b.height >= 18
        ? [cy, b.y + b.height * 0.25, b.y + b.height * 0.75]
        : [cy];

    // Account for any extra fullBbox width/height (e.g. leading ▽/▼/【3】 or trailing THRU/SLOT suffix)
    // so Tier-0 probes naturally clear prefixes/suffixes instead of sitting on top of them.
    const padRight = Math.max(0, fb.x + fb.width - (b.x + b.width));
    const padLeft = Math.max(0, b.x - fb.x);
    const padTop = Math.max(0, b.y - fb.y);
    const padBot = Math.max(0, fb.y + fb.height - (b.y + b.height));

    for (let si = 0; si < distSteps.length; si++) {
      const d = baseDist + distSteps[si];
      if (!isVertical) {
        // Horizontal dims: prefer LEFT (natural reading order: balloon -> value), then RIGHT, then UP/DN
        for (let ai = 0; ai < vEdgeAnchors.length; ai++) {
          const ay = vEdgeAnchors[ai];
          const offCenterPen = ai === 0 ? 0 : 3.2;
          probes.push({ x: cx - halfW - padLeft - d, y: ay, tier: si * 2.6 + offCenterPen, axis: 'h', side: 'lt' });
          probes.push({ x: cx + halfW + padRight + d, y: ay, tier: si * 2.6 + 0.18 + offCenterPen, axis: 'h', side: 'rt' });
        }
        for (let ai = 0; ai < hEdgeAnchors.length; ai++) {
          const ax = hEdgeAnchors[ai];
          const offCenterPen = ai === 0 ? 0 : 3.2;
          probes.push({ x: ax, y: cy - halfH - padTop - d, tier: si * 2.6 + 0.55 + offCenterPen, axis: 'v', side: 'up' });
          probes.push({ x: ax, y: cy + halfH + padBot + d, tier: si * 2.6 + 0.8 + offCenterPen, axis: 'v', side: 'dn' });
        }
      } else {
        // Standalone vertical dims have their dimension arrows running ABOVE/BELOW, so LEFT/RIGHT
        // stay cleanly perpendicular to the dimension line and level with the visual row!
        // (Aligned horizontal ordinate rows of vertical dims are handled by Group A `pref` above.)
        for (let ai = 0; ai < vEdgeAnchors.length; ai++) {
          const ay = vEdgeAnchors[ai];
          const offCenterPen = ai === 0 ? 0 : 3.2;
          probes.push({ x: cx - halfW - padLeft - d, y: ay, tier: si * 2.6 + offCenterPen, axis: 'h', side: 'lt' });
          probes.push({ x: cx + halfW + padRight + d, y: ay, tier: si * 2.6 + 0.08 + offCenterPen, axis: 'h', side: 'rt' });
        }
        for (let ai = 0; ai < hEdgeAnchors.length; ai++) {
          const ax = hEdgeAnchors[ai];
          const offCenterPen = ai === 0 ? 0 : 3.2;
          probes.push({ x: ax, y: cy - halfH - padTop - d, tier: si * 2.6 + 0.45 + offCenterPen, axis: 'v', side: 'up' });
          probes.push({ x: ax, y: cy + halfH + padBot + d, tier: si * 2.6 + 0.5 + offCenterPen, axis: 'v', side: 'dn' });
        }
      }
    }

    let bestX = Math.max(radius + 3, Math.min(pageWidth - radius - 3, cx - halfW - baseDist));
    let bestY = Math.max(radius + 3, Math.min(pageHeight - radius - 3, cy));
    let bestAxis: 'h' | 'v' = 'h';
    let bestSide: 'up' | 'dn' | 'lt' | 'rt' = 'lt';
    let bestLeader: LeaderLineSegment | null = null;
    let bestTagRect: Rect | null = null;
    let bestPenalty = Infinity;

    for (const probe of probes) {
      const outOfBounds =
        probe.x < radius + 3 ||
        probe.x > pageWidth - radius - 3 ||
        probe.y < radius + 3 ||
        probe.y > pageHeight - radius - 3;
      const px = Math.max(radius + 3, Math.min(pageWidth - radius - 3, probe.x));
      const py = Math.max(radius + 3, Math.min(pageHeight - radius - 3, probe.y));
      const seg = computeLeaderLineSegment(px, py, radius, b);
      const leaderLen = seg ? Math.hypot(seg.x2 - seg.x1, seg.y2 - seg.y1) : 0;
      const excessLen = Math.max(0, leaderLen - radius * 2.6);

      // Strongly favor tight, short leaders hugging the dimension box
      let penalty =
        probe.tier * 8.5 +
        leaderLen * 2.6 +
        excessLen * 6.5;

      // Coherence bonus for staying on an aligned ordinate row / vertical stack's clean outward rail
      if (pref) {
        if (probe.side === pref.side) {
          penalty -= probe.alignedRail ? 44 : 24;
        } else {
          penalty += 36;
        }
      } else {
        // Gentle outward tie-breaker for standalone dims when ink/clearance is tied on both sides
        if (cx < localCx - 16 && probe.side === 'lt') penalty -= 3.5;
        else if (cx > localCx + 16 && probe.side === 'rt') penalty -= 3.5;

        // Subtle visual coherence bonus with nearby same-row or same-column already-placed siblings
        let rowBonusApplied = false;
        let colBonusApplied = false;
        for (let pi = placed.length - 1; pi >= 0; pi--) {
          const p = placed[pi];
          const ob = ordered[p.candIdx].highlightBbox;
          const oIsVertical =
            ordered[p.candIdx].orientation === 90 || ordered[p.candIdx].orientation === 270;
          if (oIsVertical !== isVertical) continue;
          const ocx = ob.x + ob.width / 2;
          const ocy = ob.y + ob.height / 2;
          if (!rowBonusApplied && Math.abs(ocy - cy) <= 12 && Math.abs(ocx - cx) <= 150) {
            if (probe.side === p.side) {
              penalty -= 5;
              if ((probe.side === 'up' || probe.side === 'dn') && Math.abs(py - p.y) <= 2.5) {
                penalty -= 4;
              }
              rowBonusApplied = true;
            }
          }
          if (!colBonusApplied && Math.abs(ocx - cx) <= 22 && Math.abs(ocy - cy) <= 45) {
            if (probe.side === p.side) {
              penalty -= 5;
              if ((probe.side === 'lt' || probe.side === 'rt') && Math.abs(px - p.x) <= 2.5) {
                penalty -= 4;
              }
              colBonusApplied = true;
            }
          }
          if (rowBonusApplied && colBonusApplied) break;
        }
      }

      if (outOfBounds) penalty += 420;
      // Penalize any clamp-induced slant so strict horizontal/vertical placement always wins
      if (seg && Math.abs(seg.x1 - seg.x2) > 0.25 && Math.abs(seg.y1 - seg.y2) > 0.25) {
        penalty += 520;
      }

      const circleRect: Rect = {
        x: px - radius - 1.2,
        y: py - radius - 1.2,
        width: (radius + 1.2) * 2,
        height: (radius + 1.2) * 2,
      };
      const tightCircleRect: Rect = {
        x: px - radius - 0.6,
        y: py - radius - 0.6,
        width: (radius + 0.6) * 2,
        height: (radius + 0.6) * 2,
      };

      // 1. Balloon-to-balloon clearance & never sitting on another balloon's leader line
      for (const p of fixedExisting) {
        const d = Math.hypot(px - p.x, py - p.y);
        const minSep = radius + p.r + minBalloonGap;
        if (d < minSep) penalty += (minSep - d) * 85;
        if (
          p.leader &&
          segmentIntersectsRect(p.leader.x1, p.leader.y1, p.leader.x2, p.leader.y2, tightCircleRect)
        ) {
          penalty += 260;
        }
      }
      for (const p of placed) {
        const d = Math.hypot(px - p.x, py - p.y);
        if (d < minCenterGap) penalty += (minCenterGap - d) * 85;
        if (
          p.leader &&
          segmentIntersectsRect(p.leader.x1, p.leader.y1, p.leader.x2, p.leader.y2, tightCircleRect)
        ) {
          penalty += 280;
        }
        if (reserveTagSpace && p.tagRect && rectsIntersect(circleRect, p.tagRect)) {
          penalty += 18;
        }
      }

      // 2. Balloon must NOT overlap any dimension box or non-dimension drawing text (THRU/SLOT/TYP/0/A)
      for (let oi = 0; oi < fullBoxes.length; oi++) {
        if (rectsIntersect(circleRect, fullBoxes[oi])) penalty += 260;
      }
      for (const eb of existingBoxes) {
        if (rectsIntersect(circleRect, eb)) penalty += 240;
      }
      for (const tb of textObstacles) {
        if (rectsIntersect(circleRect, tb)) penalty += 165;
      }

      // 3. Prefer open white space outside CAD part geometry via vector ink-density grid
      if (inkGrid) {
        penalty += sampleInkGridDensity(inkGrid, circleRect) * 44;
      }

      // 4. Leader line MUST NOT cross through ANY other dimension box, balloon circle, or leader!
      if (seg) {
        for (let oi = 0; oi < captureBoxes.length; oi++) {
          if (oi === ci) continue;
          if (segmentIntersectsRect(seg.x1, seg.y1, seg.x2, seg.y2, captureBoxes[oi])) {
            penalty += 540;
          }
        }
        for (const eb of existingBoxes) {
          if (segmentIntersectsRect(seg.x1, seg.y1, seg.x2, seg.y2, eb)) {
            penalty += 440;
          }
        }
        for (const tb of textObstacles) {
          if (segmentIntersectsRect(seg.x1, seg.y1, seg.x2, seg.y2, tb)) {
            penalty += 85;
          }
        }
        for (const p of placed) {
          const pRect: Rect = {
            x: p.x - p.r - 0.6,
            y: p.y - p.r - 0.6,
            width: (p.r + 0.6) * 2,
            height: (p.r + 0.6) * 2,
          };
          if (segmentIntersectsRect(seg.x1, seg.y1, seg.x2, seg.y2, pRect)) {
            penalty += 280;
          }
          if (
            p.leader &&
            segmentsIntersect(
              seg.x1,
              seg.y1,
              seg.x2,
              seg.y2,
              p.leader.x1,
              p.leader.y1,
              p.leader.x2,
              p.leader.y2,
            )
          ) {
            penalty += 260;
          }
        }
        for (const e of fixedExisting) {
          const eRect: Rect = {
            x: e.x - e.r - 0.6,
            y: e.y - e.r - 0.6,
            width: (e.r + 0.6) * 2,
            height: (e.r + 0.6) * 2,
          };
          if (segmentIntersectsRect(seg.x1, seg.y1, seg.x2, seg.y2, eRect)) {
            penalty += 240;
          }
          if (
            e.leader &&
            segmentsIntersect(
              seg.x1,
              seg.y1,
              seg.x2,
              seg.y2,
              e.leader.x1,
              e.leader.y1,
              e.leader.x2,
              e.leader.y2,
            )
          ) {
            penalty += 220;
          }
        }
        if (inkGrid && leaderLen > baseGap + 2) {
          const midRect: Rect = {
            x: (seg.x1 + seg.x2) / 2 - 2,
            y: (seg.y1 + seg.y2) / 2 - 2,
            width: 4,
            height: 4,
          };
          penalty += sampleInkGridDensity(inkGrid, midRect) * 16;
        }
      }

      // 5. Optional companion tag clearance (ONLY when showDimensionLabels is enabled!)
      let chosenSlot: Rect | null = null;
      if (reserveTagSpace && tagSz) {
        const tagSlots: Rect[] = [];
        const dxBox = px - cx;
        const dyBox = py - cy;
        if (dxBox >= 0) {
          tagSlots.push({ x: px + radius + tagGap, y: py - tagSz.height / 2, width: tagSz.width, height: tagSz.height });
        } else {
          tagSlots.push({ x: px - radius - tagGap - tagSz.width, y: py - tagSz.height / 2, width: tagSz.width, height: tagSz.height });
        }
        if (Math.abs(dyBox) > halfH) {
          tagSlots.push(
            dxBox >= 0
              ? { x: px - radius - tagGap - tagSz.width, y: py - tagSz.height / 2, width: tagSz.width, height: tagSz.height }
              : { x: px + radius + tagGap, y: py - tagSz.height / 2, width: tagSz.width, height: tagSz.height },
          );
        }
        tagSlots.push({ x: px - tagSz.width / 2, y: py - radius - tagGap - tagSz.height, width: tagSz.width, height: tagSz.height });
        tagSlots.push({ x: px - tagSz.width / 2, y: py + radius + tagGap, width: tagSz.width, height: tagSz.height });

        let bestSlotPen = Infinity;
        for (let ti = 0; ti < tagSlots.length; ti++) {
          const slot = tagSlots[ti];
          let sp = ti * 2;
          if (slot.x < 2 || slot.x + slot.width > pageWidth - 2 || slot.y < 2 || slot.y + slot.height > pageHeight - 2) {
            sp += 45;
          }
          for (let oi = 0; oi < captureBoxes.length; oi++) {
            if (rectsIntersect(slot, captureBoxes[oi])) sp += 40;
          }
          for (const p of placed) {
            const pr: Rect = { x: p.x - p.r - 1, y: p.y - p.r - 1, width: (p.r + 1) * 2, height: (p.r + 1) * 2 };
            if (rectsIntersect(slot, pr)) sp += 45;
            if (p.tagRect && rectsIntersect(slot, p.tagRect)) sp += 35;
          }
          if (sp < bestSlotPen) {
            bestSlotPen = sp;
            chosenSlot = slot;
          }
        }
        penalty += Math.min(18, bestSlotPen * 0.22);
      }

      if (penalty < bestPenalty) {
        bestPenalty = penalty;
        bestX = px;
        bestY = py;
        bestAxis = probe.axis;
        bestSide = probe.side;
        bestLeader = seg;
        bestTagRect = chosenSlot;
      }
    }

    placed.push({
      x: bestX,
      y: bestY,
      r: radius,
      candIdx: ci,
      axis: bestAxis,
      side: bestSide,
      leader: bestLeader,
      tagRect: bestTagRect,
    });
    result.push({
      ...effectiveStyle,
      id: createId(),
      page: c.page,
      x: bestX,
      y: bestY,
      number: num++,
      dimension: { ...c.dimension },
    });
  }

  // Bounded axis-locked collision relaxation: gently nudges any residual overlaps outward along
  // their orthogonal axis while strictly capping max leader length so leaders NEVER grow long.
  const maxRelaxLeader = Math.max(effectiveStyle.size * 2.1, 14);
  for (let iter = 0; iter < 6; iter++) {
    let movedAny = false;
    for (let i = 0; i < placed.length; i++) {
      let fx = 0;
      let fy = 0;
      const a = placed[i];
      const ownBox = ordered[a.candIdx].highlightBbox;
      const ownCx = ownBox.x + ownBox.width / 2;
      const ownCy = ownBox.y + ownBox.height / 2;
      for (let j = 0; j < placed.length; j++) {
        if (i === j) continue;
        const b = placed[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const d = Math.hypot(dx, dy) || 0.01;
        if (d < minCenterGap) {
          const push = (minCenterGap - d) * 0.55;
          if (a.axis === 'h') {
            fx += (a.x >= ownCx ? 1 : -1) * push;
          } else {
            fy += (a.y >= ownCy ? 1 : -1) * push;
          }
        }
      }
      const cr: Rect = { x: a.x - radius, y: a.y - radius, width: radius * 2, height: radius * 2 };
      for (const box of fullBoxes) {
        if (rectsIntersect(cr, box)) {
          if (a.axis === 'h') {
            fx += (a.x >= ownCx ? 1 : -1) * 3.5;
          } else {
            fy += (a.y >= ownCy ? 1 : -1) * 3.5;
          }
        }
      }
      if (Math.abs(fx) > 0.2 || Math.abs(fy) > 0.2) {
        const nx = a.axis === 'h' ? Math.max(radius + 3, Math.min(pageWidth - radius - 3, a.x + fx)) : a.x;
        const ny = a.axis === 'v' ? Math.max(radius + 3, Math.min(pageHeight - radius - 3, a.y + fy)) : a.y;
        const nextSeg = computeLeaderLineSegment(nx, ny, radius, ownBox);
        const nextLen = nextSeg ? Math.hypot(nextSeg.x2 - nextSeg.x1, nextSeg.y2 - nextSeg.y1) : 0;
        if (nextLen > maxRelaxLeader) continue;

        let createsConflict = false;
        if (nextSeg) {
          for (let oi = 0; oi < captureBoxes.length; oi++) {
            if (oi === a.candIdx) continue;
            if (segmentIntersectsRect(nextSeg.x1, nextSeg.y1, nextSeg.x2, nextSeg.y2, captureBoxes[oi])) {
              createsConflict = true;
              break;
            }
          }
          if (!createsConflict) {
            for (let j = 0; j < placed.length; j++) {
              if (i === j) continue;
              const other = placed[j];
              const oRect: Rect = {
                x: other.x - other.r - 0.5,
                y: other.y - other.r - 0.5,
                width: (other.r + 0.5) * 2,
                height: (other.r + 0.5) * 2,
              };
              if (segmentIntersectsRect(nextSeg.x1, nextSeg.y1, nextSeg.x2, nextSeg.y2, oRect)) {
                createsConflict = true;
                break;
              }
              if (
                other.leader &&
                segmentsIntersect(
                  nextSeg.x1,
                  nextSeg.y1,
                  nextSeg.x2,
                  nextSeg.y2,
                  other.leader.x1,
                  other.leader.y1,
                  other.leader.x2,
                  other.leader.y2,
                )
              ) {
                createsConflict = true;
                break;
              }
            }
          }
        }
        if (!createsConflict) {
          a.x = nx;
          a.y = ny;
          a.leader = nextSeg;
          movedAny = true;
        }
      }
    }
    if (!movedAny) break;
  }

  for (let i = 0; i < result.length; i++) {
    const ownBox = ordered[placed[i].candIdx].highlightBbox;
    let rx = Math.round(placed[i].x * 10) / 10;
    let ry = Math.round(placed[i].y * 10) / 10;
    // Ensure rounding never nudges a coordinate 0.05pt past the box edge and breaks orthogonality
    if (placed[i].axis === 'h' && ownBox.height >= 0.4) {
      ry = Math.max(ownBox.y + 0.1, Math.min(ownBox.y + ownBox.height - 0.1, ry));
    } else if (placed[i].axis === 'v' && ownBox.width >= 0.4) {
      rx = Math.max(ownBox.x + 0.1, Math.min(ownBox.x + ownBox.width - 0.1, rx));
    }
    result[i].x = rx;
    result[i].y = ry;
  }

  return result;
}
