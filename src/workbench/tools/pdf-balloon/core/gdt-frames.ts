import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFPageProxy } from 'pdfjs-dist';
import type { Rect } from '../types';
import {
  classifyGdtSymbolFromStrokes,
  classifyVectorGlyphKeyTriangle,
  isVectorGlyphDiameterSymbol,
  type GdtSymbolChar,
  type SimpleSegment,
} from './gdt-symbols';

export interface PageInkGrid {
  cellSize: number;
  cols: number;
  rows: number;
  /** Accumulated drawing-geometry stroke weight per cell (0..255) */
  counts: Uint8Array;
}

export interface PageVectorGeometry {
  frames: VectorGdtFrame[];
  /** Compact vector primitives retained for local ROI detection of Ø prefixes and ( ) delimiters */
  smallPrimitives: FrameVectorPrimitive[];
  /** Merged horizontal & vertical axis segments for detecting wrapping basic-dimension [ ] boxes */
  hSegs: AxisHSegment[];
  vSegs: AxisVSegment[];
  /** Coarse 2D drawing-geometry ink grid for placing balloons in open white space */
  inkGrid?: PageInkGrid;
}

export interface VectorGdtFrame {
  /** Outer bounding box of the entire GD&T feature control frame in viewport scale=1 coords */
  bbox: Rect;
  /** Reading orientation: 0 = horizontal L->R, 270 = vertical B->T */
  orientation: 0 | 270;
  /** Individual compartments in reading order: [symbolBox, valueBox, datum1?, datum2?, ...] */
  compartments: Rect[];
  /** Classified canonical GD&T symbol from Compartment 0 strokes (null if text-based or unrecognized) */
  detectedSymbol: GdtSymbolChar | null;
  /** Classification confidence (0..1) */
  symbolConfidence: number;
  /** True when Compartment 0 contains non-border vector strokes */
  hasSymbolStrokes: boolean;
  /** True when Compartment 1 contains a vector-drawn Ø diameter symbol (e.g. SolidWorks | ⌖ | Ø 0.00 | A |) */
  detectedDiameterZone?: boolean;
}

export interface AxisHSegment {
  y: number;
  x1: number;
  x2: number;
}

export interface AxisVSegment {
  x: number;
  y1: number;
  y2: number;
}

export interface FrameVectorPrimitive {
  segs: SimpleSegment[];
  x: number;
  y: number;
  x2: number;
  y2: number;
  isFilled: boolean;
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

function applyPt(m: readonly number[], x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function flattenCubic(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  steps = 8,
): SimpleSegment[] {
  const segs: SimpleSegment[] = [];
  let px = x0;
  let py = y0;
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const u = 1 - t;
    const nx = u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3;
    const ny = u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3;
    segs.push([px, py, nx, ny]);
    px = nx;
    py = ny;
  }
  return segs;
}

function flattenQuad(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  steps = 6,
): SimpleSegment[] {
  const segs: SimpleSegment[] = [];
  let px = x0;
  let py = y0;
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const u = 1 - t;
    const nx = u * u * x0 + 2 * u * t * x1 + t * t * x2;
    const ny = u * u * y0 + 2 * u * t * y1 + t * t * y2;
    segs.push([px, py, nx, ny]);
    px = nx;
    py = ny;
  }
  return segs;
}

function mergeAxisHSegments(raw: AxisHSegment[]): AxisHSegment[] {
  if (!raw.length) return [];
  const sorted = [...raw].sort((a, b) => a.y - b.y || a.x1 - b.x1);
  const clusters: Array<{ ySum: number; count: number; items: AxisHSegment[] }> = [];

  for (const s of sorted) {
    const last = clusters[clusters.length - 1];
    if (last && Math.abs(s.y - last.ySum / last.count) <= 0.75) {
      last.ySum += s.y;
      last.count++;
      last.items.push(s);
    } else {
      clusters.push({ ySum: s.y, count: 1, items: [s] });
    }
  }

  const merged: AxisHSegment[] = [];
  for (const c of clusters) {
    const y = c.ySum / c.count;
    c.items.sort((a, b) => a.x1 - b.x1);
    let curX1 = c.items[0].x1;
    let curX2 = c.items[0].x2;
    for (let i = 1; i < c.items.length; i++) {
      const it = c.items[i];
      if (it.x1 <= curX2 + 1.0) {
        if (it.x2 > curX2) curX2 = it.x2;
      } else {
        if (curX2 - curX1 >= 2.5) merged.push({ y, x1: curX1, x2: curX2 });
        curX1 = it.x1;
        curX2 = it.x2;
      }
    }
    if (curX2 - curX1 >= 2.5) merged.push({ y, x1: curX1, x2: curX2 });
  }
  return merged;
}

function mergeAxisVSegments(raw: AxisVSegment[]): AxisVSegment[] {
  if (!raw.length) return [];
  const sorted = [...raw].sort((a, b) => a.x - b.x || a.y1 - b.y1);
  const clusters: Array<{ xSum: number; count: number; items: AxisVSegment[] }> = [];

  for (const s of sorted) {
    const last = clusters[clusters.length - 1];
    if (last && Math.abs(s.x - last.xSum / last.count) <= 0.75) {
      last.xSum += s.x;
      last.count++;
      last.items.push(s);
    } else {
      clusters.push({ xSum: s.x, count: 1, items: [s] });
    }
  }

  const merged: AxisVSegment[] = [];
  for (const c of clusters) {
    const x = c.xSum / c.count;
    c.items.sort((a, b) => a.y1 - b.y1);
    let curY1 = c.items[0].y1;
    let curY2 = c.items[0].y2;
    for (let i = 1; i < c.items.length; i++) {
      const it = c.items[i];
      if (it.y1 <= curY2 + 1.0) {
        if (it.y2 > curY2) curY2 = it.y2;
      } else {
        if (curY2 - curY1 >= 2.5) merged.push({ x, y1: curY1, y2: curY2 });
        curY1 = it.y1;
        curY2 = it.y2;
      }
    }
    if (curY2 - curY1 >= 2.5) merged.push({ x, y1: curY1, y2: curY2 });
  }
  return merged;
}

function clusterSortedCoords(values: number[], tol = 1.0): number[] {
  if (!values.length) return [];
  const sorted = [...values].sort((a, b) => a - b);
  const out: number[] = [];
  let sum = sorted[0];
  let count = 1;
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] - sum / count <= tol) {
      sum += sorted[i];
      count++;
    } else {
      out.push(sum / count);
      sum = sorted[i];
      count = 1;
    }
  }
  out.push(sum / count);
  return out;
}

function extractInteriorPrimitives(
  comp: Rect,
  primitives: readonly FrameVectorPrimitive[],
): { segs: SimpleSegment[]; matched: FrameVectorPrimitive[] } {
  const minDim = Math.min(comp.width, comp.height);
  const borderTol = Math.max(0.45, Math.min(1.4, minDim * 0.08));
  const x0 = comp.x;
  const x1 = comp.x + comp.width;
  const y0 = comp.y;
  const y1 = comp.y + comp.height;

  const segs: SimpleSegment[] = [];
  const matched: FrameVectorPrimitive[] = [];

  for (const prim of primitives) {
    if (prim.x2 < x0 - 0.5 || prim.x > x1 + 0.5 || prim.y2 < y0 - 0.5 || prim.y > y1 + 0.5) {
      continue;
    }
    if (
      prim.x < x0 - comp.width * 0.35 ||
      prim.x2 > x1 + comp.width * 0.35 ||
      prim.y < y0 - comp.height * 0.35 ||
      prim.y2 > y1 + comp.height * 0.35
    ) {
      continue;
    }

    const primInterior: SimpleSegment[] = [];
    for (const [ax, ay, bx, by] of prim.segs) {
      const mx = (ax + bx) / 2;
      const my = (ay + by) / 2;
      if (mx < x0 - 0.3 || mx > x1 + 0.3 || my < y0 - 0.3 || my > y1 + 0.3) continue;

      const dx = Math.abs(bx - ax);
      const dy = Math.abs(by - ay);
      const onTop = Math.abs(ay - y0) <= borderTol && Math.abs(by - y0) <= borderTol && dy <= borderTol;
      const onBot = Math.abs(ay - y1) <= borderTol && Math.abs(by - y1) <= borderTol && dy <= borderTol;
      const onLeft = Math.abs(ax - x0) <= borderTol && Math.abs(bx - x0) <= borderTol && dx <= borderTol;
      const onRight = Math.abs(ax - x1) <= borderTol && Math.abs(bx - x1) <= borderTol && dx <= borderTol;
      if (onTop || onBot || onLeft || onRight) continue;

      primInterior.push([ax, ay, bx, by]);
      segs.push([ax, ay, bx, by]);
    }
    if (primInterior.length) {
      let px0 = Infinity;
      let py0 = Infinity;
      let px1 = -Infinity;
      let py1 = -Infinity;
      for (const [a, b, c, d] of primInterior) {
        if (a < px0) px0 = a;
        if (c < px0) px0 = c;
        if (a > px1) px1 = a;
        if (c > px1) px1 = c;
        if (b < py0) py0 = b;
        if (d < py0) py0 = d;
        if (b > py1) py1 = b;
        if (d > py1) py1 = d;
      }
      matched.push({
        segs: primInterior,
        x: px0,
        y: py0,
        x2: px1,
        y2: py1,
        isFilled: prim.isFilled,
      });
    }
  }

  return { segs, matched };
}

/**
 * Checks whether Compartment 1 contains a vector-drawn Ø diameter symbol (circle + diagonal slash),
 * which CAD tools like SolidWorks draw as vector strokes alongside TrueType tolerance digits (e.g. | ⌖ | Ø 0.00 | A |).
 */
function detectDiameterSymbolInCompartment(
  comp1: Rect,
  primitives: readonly FrameVectorPrimitive[],
  orientation: 0 | 270,
): boolean {
  const { matched } = extractInteriorPrimitives(comp1, primitives);
  if (!matched.length) return false;

  // Group touching/overlapping primitives inside Compartment 1 into glyph clusters
  const used = new Uint8Array(matched.length);
  for (let i = 0; i < matched.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const group: FrameVectorPrimitive[] = [matched[i]];
    let gx0 = matched[i].x;
    let gy0 = matched[i].y;
    let gx1 = matched[i].x2;
    let gy1 = matched[i].y2;

    let expanded = true;
    while (expanded) {
      expanded = false;
      for (let j = 0; j < matched.length; j++) {
        if (used[j]) continue;
        const p = matched[j];
        if (p.x <= gx1 + 1.0 && p.x2 >= gx0 - 1.0 && p.y <= gy1 + 1.0 && p.y2 >= gy0 - 1.0) {
          used[j] = 1;
          group.push(p);
          if (p.x < gx0) gx0 = p.x;
          if (p.y < gy0) gy0 = p.y;
          if (p.x2 > gx1) gx1 = p.x2;
          if (p.y2 > gy1) gy1 = p.y2;
          expanded = true;
        }
      }
    }

    // Ø sits in the leading half of Compartment 1 (never after the tolerance value)
    const leadingHalfOk =
      orientation === 0
        ? (gx0 + gx1) / 2 <= comp1.x + comp1.width * 0.6
        : (gy0 + gy1) / 2 >= comp1.y + comp1.height * 0.4;
    if (!leadingHalfOk) continue;

    const clusterSegs = group.flatMap((g) => g.segs);
    if (isVectorGlyphDiameterSymbol(clusterSegs, orientation)) {
      return true;
    }
  }
  return false;
}

/**
 * Splits a sorted list of divider coordinates along a shared top/bottom span into contiguous
 * frame runs (prevents a collinear leader/unrelated bar from merging two separate frames).
 */
function splitContiguousDividerGroups(coords: number[], maxGap: number): number[][] {
  if (coords.length < 3) return [];
  const groups: number[][] = [];
  let cur: number[] = [coords[0]];
  for (let i = 1; i < coords.length; i++) {
    if (coords[i] - coords[i - 1] <= maxGap) {
      cur.push(coords[i]);
    } else {
      if (cur.length >= 3) groups.push(cur);
      cur = [coords[i]];
    }
  }
  if (cur.length >= 3) groups.push(cur);
  return groups;
}

/**
 * Pure geometry detector reconstructing horizontal (0°) and vertical (270°) multi-compartment
 * GD&T feature control frames and classifying Compartment 0 strokes among all 14 GD&T symbols
 * plus optional Compartment 1 vector Ø diameter zones.
 * Exported for direct unit testing without PDF.js.
 */
export function detectVectorGdtFramesFromPrimitives(
  rawH: AxisHSegment[],
  rawV: AxisVSegment[],
  primitives: FrameVectorPrimitive[],
): VectorGdtFrame[] {
  const hSegs = mergeAxisHSegments(rawH);
  const vSegs = mergeAxisVSegments(rawV);
  const frames: VectorGdtFrame[] = [];

  // Guard against extremely noisy CAD hatch pages
  const hPool = hSegs.length > 6000 ? hSegs.filter((s) => s.x2 - s.x1 >= 8 && s.x2 - s.x1 <= 420) : hSegs;
  const vPool = vSegs.length > 6000 ? vSegs.filter((s) => s.y2 - s.y1 >= 3.5 && s.y2 - s.y1 <= 420) : vSegs;

  // --- 1. Horizontal GD&T frames (0°) ---
  for (let i = 0; i < hPool.length; i++) {
    const top = hPool[i];
    if (top.x2 - top.x1 < 7) continue;
    for (let j = i + 1; j < hPool.length; j++) {
      const bot = hPool[j];
      const H = bot.y - top.y;
      if (H < 3.5) continue;
      if (H > 68) break; // hPool is sorted by y!

      const ox1 = Math.max(top.x1, bot.x1);
      const ox2 = Math.min(top.x2, bot.x2);
      const ow = ox2 - ox1;
      if (ow < H * 1.3 || ow > 440) continue;

      // Skip if there is a full-width intermediate horizontal divider (would be multi-row union)
      let hasMidDivider = false;
      for (let m = i + 1; m < j; m++) {
        const mid = hPool[m];
        if (mid.y <= top.y + H * 0.2 || mid.y >= bot.y - H * 0.2) continue;
        const mOv = Math.min(mid.x2, ox2) - Math.max(mid.x1, ox1);
        if (mOv >= ow * 0.78) {
          hasMidDivider = true;
          break;
        }
      }
      if (hasMidDivider) continue;

      // Tight proportional divider endpoint tolerance: real compartment dividers touch top.y & bot.y,
      // whereas interior symbol strokes (e.g. ⌖ vertical crosshair, ⊥ stem, ∥ bars) stop inset inside the box!
      const divTol = Math.min(0.65, Math.max(0.28, H * 0.055));
      const vXs: number[] = [];
      for (const v of vPool) {
        if (v.x < ox1 - 1.2 || v.x > ox2 + 1.2) continue;
        if (v.y1 <= top.y + divTol && v.y2 >= bot.y - divTol) {
          vXs.push(v.x);
        }
      }
      const xsAll = clusterSortedCoords(vXs, Math.min(1.1, Math.max(0.45, H * 0.08)));
      const groups = splitContiguousDividerGroups(xsAll, Math.max(24, H * 6.5));

      for (const xs of groups) {
        if (xs.length < 3) continue;
        const firstW = xs[1] - xs[0];
        const secondW = xs[2] - xs[1];
        if (firstW < H * 0.5 || firstW > H * 2.25) continue;
        if (secondW < H * 0.5) continue;
        if (xs[xs.length - 1] - xs[0] > 400) continue;

        const compartments: Rect[] = [];
        for (let k = 0; k < xs.length - 1; k++) {
          compartments.push({
            x: xs[k],
            y: top.y,
            width: xs[k + 1] - xs[k],
            height: H,
          });
        }
        const bbox: Rect = {
          x: xs[0],
          y: top.y,
          width: xs[xs.length - 1] - xs[0],
          height: H,
        };
        const { segs: interior } = extractInteriorPrimitives(compartments[0], primitives);
        const cls = interior.length ? classifyGdtSymbolFromStrokes(interior, 0) : null;
        const detectedDiameterZone = detectDiameterSymbolInCompartment(
          compartments[1],
          primitives,
          0,
        );
        frames.push({
          bbox,
          orientation: 0,
          compartments,
          detectedSymbol: cls?.symbol ?? null,
          symbolConfidence: cls?.confidence ?? 0,
          hasSymbolStrokes: interior.length > 0,
          ...(detectedDiameterZone ? { detectedDiameterZone: true } : {}),
        });
      }
    }
  }

  // --- 2. Vertical GD&T frames (270°, reading bottom-to-top) ---
  for (let i = 0; i < vPool.length; i++) {
    const left = vPool[i];
    if (left.y2 - left.y1 < 7) continue;
    for (let j = i + 1; j < vPool.length; j++) {
      const right = vPool[j];
      const W = right.x - left.x;
      if (W < 3.5) continue;
      if (W > 68) break; // vPool is sorted by x!

      const oy1 = Math.max(left.y1, right.y1);
      const oy2 = Math.min(left.y2, right.y2);
      const oh = oy2 - oy1;
      if (oh < W * 1.3 || oh > 440) continue;

      let hasMidDivider = false;
      for (let m = i + 1; m < j; m++) {
        const mid = vPool[m];
        if (mid.x <= left.x + W * 0.2 || mid.x >= right.x - W * 0.2) continue;
        const mOv = Math.min(mid.y2, oy2) - Math.max(mid.y1, oy1);
        if (mOv >= oh * 0.78) {
          hasMidDivider = true;
          break;
        }
      }
      if (hasMidDivider) continue;

      const divTol = Math.min(0.65, Math.max(0.28, W * 0.055));
      const hYs: number[] = [];
      for (const h of hPool) {
        if (h.y < oy1 - 1.2 || h.y > oy2 + 1.2) continue;
        if (h.x1 <= left.x + divTol && h.x2 >= right.x - divTol) {
          hYs.push(h.y);
        }
      }
      const ysAscAll = clusterSortedCoords(hYs, Math.min(1.1, Math.max(0.45, W * 0.08)));
      const groups = splitContiguousDividerGroups(ysAscAll, Math.max(24, W * 6.5));

      for (const ysAsc of groups) {
        if (ysAsc.length < 3) continue;
        // Reading order for 270° vertical CAD text is bottom-to-top (y descending!)
        const ysDesc = [...ysAsc].reverse();
        const firstH = ysDesc[0] - ysDesc[1];
        const secondH = ysDesc[1] - ysDesc[2];
        if (firstH < W * 0.5 || firstH > W * 2.25) continue;
        if (secondH < W * 0.5) continue;
        if (ysDesc[0] - ysDesc[ysDesc.length - 1] > 400) continue;

        const compartments: Rect[] = [];
        for (let k = 0; k < ysDesc.length - 1; k++) {
          compartments.push({
            x: left.x,
            y: ysDesc[k + 1],
            width: W,
            height: ysDesc[k] - ysDesc[k + 1],
          });
        }
        const bbox: Rect = {
          x: left.x,
          y: ysAsc[0],
          width: W,
          height: ysAsc[ysAsc.length - 1] - ysAsc[0],
        };
        const { segs: interior } = extractInteriorPrimitives(compartments[0], primitives);
        const cls = interior.length ? classifyGdtSymbolFromStrokes(interior, 270) : null;
        const detectedDiameterZone = detectDiameterSymbolInCompartment(
          compartments[1],
          primitives,
          270,
        );
        frames.push({
          bbox,
          orientation: 270,
          compartments,
          detectedSymbol: cls?.symbol ?? null,
          symbolConfidence: cls?.confidence ?? 0,
          hasSymbolStrokes: interior.length > 0,
          ...(detectedDiameterZone ? { detectedDiameterZone: true } : {}),
        });
      }
    }
  }

  // Deduplicate frames covering essentially the same bounding box (prefer higher confidence / more compartments)
  frames.sort(
    (a, b) =>
      (b.detectedSymbol ? 1 : 0) - (a.detectedSymbol ? 1 : 0) ||
      b.compartments.length - a.compartments.length ||
      b.symbolConfidence - a.symbolConfidence,
  );
  const kept: VectorGdtFrame[] = [];
  for (const f of frames) {
    const fArea = Math.max(1, f.bbox.width * f.bbox.height);
    let perpCoveredArea = 0;
    const dup = kept.some((k) => {
      const ix1 = Math.max(f.bbox.x, k.bbox.x);
      const iy1 = Math.max(f.bbox.y, k.bbox.y);
      const ix2 = Math.min(f.bbox.x + f.bbox.width, k.bbox.x + k.bbox.width);
      const iy2 = Math.min(f.bbox.y + f.bbox.height, k.bbox.y + k.bbox.height);
      const inter = Math.max(0, ix2 - ix1) * Math.max(0, iy2 - iy1);
      if (inter <= 0) return false;
      if (k.orientation !== f.orientation) {
        perpCoveredArea += inter;
      }
      const minArea = Math.max(1, Math.min(fArea, k.bbox.width * k.bbox.height));
      return inter / minArea > 0.72;
    });
    if (!dup && perpCoveredArea / fArea <= 0.8) kept.push(f);
  }

  return kept;
}

/**
 * Samples normalized drawing-geometry ink density (0..1) inside `rect` on `inkGrid`.
 * Returns 0 in open white space and approaches 1 over dense CAD part geometry.
 */
export function sampleInkGridDensity(inkGrid: PageInkGrid | undefined, rect: Rect): number {
  if (!inkGrid || inkGrid.cols <= 0 || inkGrid.rows <= 0) return 0;
  const cs = inkGrid.cellSize;
  const c0 = Math.max(0, Math.floor(rect.x / cs));
  const c1 = Math.min(inkGrid.cols - 1, Math.floor((rect.x + rect.width) / cs));
  const r0 = Math.max(0, Math.floor(rect.y / cs));
  const r1 = Math.min(inkGrid.rows - 1, Math.floor((rect.y + rect.height) / cs));
  if (c1 < c0 || r1 < r0) return 0;
  let sum = 0;
  let cells = 0;
  for (let r = r0; r <= r1; r++) {
    const rowOff = r * inkGrid.cols;
    for (let c = c0; c <= c1; c++) {
      sum += Math.min(8, inkGrid.counts[rowOff + c]);
      cells++;
    }
  }
  if (!cells) return 0;
  return Math.min(1, sum / (cells * 4.5));
}

/**
 * Detects a standalone vector-drawn Ø diameter symbol immediately preceding a normal
 * dimension text span (e.g. SolidWorks drawing Ø as circle + diagonal slash to the left
 * of "11.00 +0.08/0.00 THRU" or "3.38±0.10 THRU").
 */
export function detectLeadingVectorDiameter(
  textBbox: Rect,
  orientation: 0 | 90 | 180 | 270,
  fontHeight: number,
  primitives: readonly FrameVectorPrimitive[],
): Rect | null {
  if (!primitives.length || (orientation !== 0 && orientation !== 270)) return null;
  const fh = Math.max(4, fontHeight);
  const roi: Rect =
    orientation === 0
      ? {
          x: textBbox.x - fh * 1.65,
          y: textBbox.y - fh * 0.45,
          width: fh * 1.9,
          height: textBbox.height + fh * 0.9,
        }
      : {
          x: textBbox.x - fh * 0.45,
          y: textBbox.y + textBbox.height - fh * 0.25,
          width: textBbox.width + fh * 0.9,
          height: fh * 1.9,
        };

  const rx1 = roi.x + roi.width;
  const ry1 = roi.y + roi.height;
  const maxPrimSpan = fh * 1.45;
  const nearby: FrameVectorPrimitive[] = [];
  for (const p of primitives) {
    if (p.x2 < roi.x || p.x > rx1 || p.y2 < roi.y || p.y > ry1) continue;
    if (p.x2 - p.x > maxPrimSpan || p.y2 - p.y > maxPrimSpan) continue;
    nearby.push(p);
  }
  if (!nearby.length) return null;

  const mergeMargin = Math.max(1.2, fh * 0.14);
  const used = new Uint8Array(nearby.length);
  let bestRect: Rect | null = null;
  let bestGap = Infinity;

  for (let i = 0; i < nearby.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const group: FrameVectorPrimitive[] = [nearby[i]];
    let gx0 = nearby[i].x;
    let gy0 = nearby[i].y;
    let gx1 = nearby[i].x2;
    let gy1 = nearby[i].y2;

    let expanded = true;
    while (expanded) {
      expanded = false;
      for (let j = 0; j < nearby.length; j++) {
        if (used[j]) continue;
        const p = nearby[j];
        if (
          p.x <= gx1 + mergeMargin &&
          p.x2 >= gx0 - mergeMargin &&
          p.y <= gy1 + mergeMargin &&
          p.y2 >= gy0 - mergeMargin
        ) {
          used[j] = 1;
          group.push(p);
          if (p.x < gx0) gx0 = p.x;
          if (p.y < gy0) gy0 = p.y;
          if (p.x2 > gx1) gx1 = p.x2;
          if (p.y2 > gy1) gy1 = p.y2;
          expanded = true;
        }
      }
    }

    const gw = gx1 - gx0;
    const gh = gy1 - gy0;
    const maxDim = Math.max(gw, gh);
    if (maxDim < fh * 0.42 || maxDim > fh * 1.45) continue;

    const gap =
      orientation === 0
        ? textBbox.x - gx1
        : gy0 - (textBbox.y + textBbox.height);
    if (gap < -fh * 0.25 || gap > fh * 0.85) continue;

    // Cross-axis alignment check: Ø center must line up with text center
    const crossOk =
      orientation === 0
        ? Math.abs((gy0 + gy1) / 2 - (textBbox.y + textBbox.height / 2)) <=
          Math.max(fh * 0.65, textBbox.height * 0.55)
        : Math.abs((gx0 + gx1) / 2 - (textBbox.x + textBbox.width / 2)) <=
          Math.max(fh * 0.65, textBbox.width * 0.55);
    if (!crossOk) continue;

    const segs = group.flatMap((g) => g.segs);
    if (isVectorGlyphDiameterSymbol(segs, orientation) && Math.abs(gap) < bestGap) {
      bestGap = Math.abs(gap);
      bestRect = { x: gx0, y: gy0, width: gw, height: gh };
    }
  }

  return bestRect;
}

/**
 * Detects vector-drawn reference parentheses `( 268.00 )` or tight basic-dimension frames `[ 176.94 ]`
 * immediately wrapping a dimension box so capture highlights and balloon placement never clip or
 * collide with the delimiters.
 */
export function detectWrappingVectorDelimiters(
  textBbox: Rect,
  orientation: 0 | 90 | 180 | 270,
  fontHeight: number,
  primitives: readonly FrameVectorPrimitive[],
  hSegs: readonly AxisHSegment[] = [],
  vSegs: readonly AxisVSegment[] = [],
): { kind: 'parens' | 'basic'; bbox: Rect } | null {
  if (orientation !== 0 && orientation !== 270) return null;
  const fh = Math.max(4, fontHeight);

  // 1. Symmetric vector reference parentheses ( ... )
  if (primitives.length) {
    if (orientation === 0) {
      const cy = textBbox.y + textBbox.height / 2;
      let leftParen: FrameVectorPrimitive | null = null;
      let rightParen: FrameVectorPrimitive | null = null;
      for (const p of primitives) {
        if (p.segs.length < 4) continue;
        const pw = p.x2 - p.x;
        const ph = p.y2 - p.y;
        if (pw > fh * 0.45 || ph < fh * 0.82 || ph > fh * 1.75) continue;
        const pcy = (p.y + p.y2) / 2;
        if (Math.abs(pcy - cy) > Math.max(fh * 0.45, textBbox.height * 0.45)) continue;
        if (p.x2 >= textBbox.x - fh * 0.65 && p.x <= textBbox.x + 2.8) {
          if (!leftParen || p.x2 > leftParen.x2) leftParen = p;
        } else if (
          p.x <= textBbox.x + textBbox.width + fh * 0.65 &&
          p.x2 >= textBbox.x + textBbox.width - 2.8
        ) {
          if (!rightParen || p.x < rightParen.x) rightParen = p;
        }
      }
      if (leftParen && rightParen) {
        const minX = Math.min(leftParen.x, textBbox.x);
        const maxX = Math.max(rightParen.x2, textBbox.x + textBbox.width);
        const minY = Math.min(leftParen.y, rightParen.y, textBbox.y);
        const maxY = Math.max(leftParen.y2, rightParen.y2, textBbox.y + textBbox.height);
        return {
          kind: 'parens',
          bbox: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
        };
      }
    } else {
      const cx = textBbox.x + textBbox.width / 2;
      let botParen: FrameVectorPrimitive | null = null;
      let topParen: FrameVectorPrimitive | null = null;
      for (const p of primitives) {
        if (p.segs.length < 4) continue;
        const pw = p.x2 - p.x;
        const ph = p.y2 - p.y;
        if (ph > fh * 0.45 || pw < fh * 0.82 || pw > fh * 1.75) continue;
        const pcx = (p.x + p.x2) / 2;
        if (Math.abs(pcx - cx) > Math.max(fh * 0.45, textBbox.width * 0.45)) continue;
        if (p.y2 >= textBbox.y - fh * 0.65 && p.y <= textBbox.y + 2.8) {
          if (!topParen || p.y2 > topParen.y2) topParen = p;
        } else if (
          p.y <= textBbox.y + textBbox.height + fh * 0.65 &&
          p.y2 >= textBbox.y + textBbox.height - 2.8
        ) {
          if (!botParen || p.y < botParen.y) botParen = p;
        }
      }
      if (topParen && botParen) {
        const minX = Math.min(topParen.x, botParen.x, textBbox.x);
        const maxX = Math.max(topParen.x2, botParen.x2, textBbox.x + textBbox.width);
        const minY = Math.min(topParen.y, textBbox.y);
        const maxY = Math.max(botParen.y2, textBbox.y + textBbox.height);
        return {
          kind: 'parens',
          bbox: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
        };
      }
    }
  }

  // 2. Tight basic-dimension box [ 176.94 ] formed by 4 enclosing axis segments
  if (hSegs.length && vSegs.length) {
    const padX = Math.max(3, fh * 0.72);
    const padY = Math.max(3, fh * 0.55);
    const x0 = textBbox.x;
    const x1 = textBbox.x + textBbox.width;
    const y0 = textBbox.y;
    const y1 = textBbox.y + textBbox.height;

    const topCandidates = hSegs.filter(
      (h) =>
        h.y >= y0 - padY &&
        h.y <= y0 + 2.2 &&
        h.x1 <= x0 + 2.2 &&
        h.x2 >= x1 - 2.2 &&
        h.x2 - h.x1 <= textBbox.width + padX * 2.4,
    );
    const botCandidates = hSegs.filter(
      (h) =>
        h.y >= y1 - 2.2 &&
        h.y <= y1 + padY &&
        h.x1 <= x0 + 2.2 &&
        h.x2 >= x1 - 2.2 &&
        h.x2 - h.x1 <= textBbox.width + padX * 2.4,
    );
    for (const th of topCandidates) {
      for (const bh of botCandidates) {
        if (Math.abs(th.x1 - bh.x1) > 1.8 || Math.abs(th.x2 - bh.x2) > 1.8) continue;
        const bx0 = Math.min(th.x1, bh.x1);
        const bx1 = Math.max(th.x2, bh.x2);
        const by0 = th.y;
        const by1 = bh.y;
        const hasLeft = vSegs.some(
          (v) => Math.abs(v.x - bx0) <= 1.6 && v.y1 <= by0 + 1.6 && v.y2 >= by1 - 1.6,
        );
        const hasRight = vSegs.some(
          (v) => Math.abs(v.x - bx1) <= 1.6 && v.y1 <= by0 + 1.6 && v.y2 >= by1 - 1.6,
        );
        if (hasLeft && hasRight) {
          return {
            kind: 'basic',
            bbox: { x: bx0, y: by0, width: bx1 - bx0, height: by1 - by0 },
          };
        }
      }
    }
  }

  return null;
}

export interface VectorGapProbe {
  /** Unit reading direction vector */
  ux: number;
  uy: number;
  /** Unit ascender direction vector (pointing visually "up" from baseline) */
  vx: number;
  vy: number;
  orientation: 0 | 90 | 180 | 270;
  /** End of previous span projected onto u */
  prevEndU: number;
  /** Start of next span projected onto u */
  nextStartU: number;
  /** Baseline coordinate projected onto v */
  baseV: number;
  fontHeight: number;
  /** Whether to also test for vector Ø inside the gap (e.g. "4-" + [Ø] + "10") */
  allowDiameter?: boolean;
  /** Whether to also test for vector × inside the gap (e.g. "4" + [×] + "Ø10") */
  allowMultiply?: boolean;
}

interface LocalSeg {
  u1: number;
  v1: number;
  u2: number;
  v2: number;
  len: number;
  uMin: number;
  uMax: number;
  vMin: number;
  vMax: number;
  uMid: number;
  vMid: number;
}

function toLocalSeg(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  ux: number,
  uy: number,
  vx: number,
  vy: number,
): LocalSeg {
  const u1 = x1 * ux + y1 * uy;
  const v1 = x1 * vx + y1 * vy;
  const u2 = x2 * ux + y2 * uy;
  const v2 = x2 * vx + y2 * vy;
  const len = Math.hypot(u2 - u1, v2 - v1);
  return {
    u1,
    v1,
    u2,
    v2,
    len,
    uMin: Math.min(u1, u2),
    uMax: Math.max(u1, u2),
    vMin: Math.min(v1, v2),
    vMax: Math.max(v1, v2),
    uMid: (u1 + u2) / 2,
    vMid: (v1 + v2) / 2,
  };
}

/**
 * Extracts elementary u/v-aligned bar segments from primitives inside a local (u, v) ROI,
 * handling both thin stroked lines (SolidWorks SimSun/FangSong `±`, `+`, `-`) and filled bar rects.
 */
function extractLocalBarSegments(
  primitives: readonly FrameVectorPrimitive[],
  uLo: number,
  uHi: number,
  vLo: number,
  vHi: number,
  ux: number,
  uy: number,
  vx: number,
  vy: number,
  fh: number,
): { uBars: LocalSeg[]; vBars: LocalSeg[]; diagSegs: LocalSeg[]; matchedPrims: FrameVectorPrimitive[] } {
  const uBars: LocalSeg[] = [];
  const vBars: LocalSeg[] = [];
  const diagSegs: LocalSeg[] = [];
  const matchedPrims: FrameVectorPrimitive[] = [];
  const maxPrimSpan = fh * 1.65;
  const minBarLen = Math.max(1.0, fh * 0.14);
  const maxBarLen = fh * 0.92;

  for (const p of primitives) {
    if (p.x2 - p.x > maxPrimSpan || p.y2 - p.y > maxPrimSpan) continue;
    // Quick project of primitive bbox corners into (u, v)
    const c0u = p.x * ux + p.y * uy;
    const c1u = p.x2 * ux + p.y2 * uy;
    const c2u = p.x * ux + p.y2 * uy;
    const c3u = p.x2 * ux + p.y * uy;
    const puMin = Math.min(c0u, c1u, c2u, c3u);
    const puMax = Math.max(c0u, c1u, c2u, c3u);
    if (puMax < uLo || puMin > uHi) continue;

    const c0v = p.x * vx + p.y * vy;
    const c1v = p.x2 * vx + p.y2 * vy;
    const c2v = p.x * vx + p.y2 * vy;
    const c3v = p.x2 * vx + p.y * vy;
    const pvMin = Math.min(c0v, c1v, c2v, c3v);
    const pvMax = Math.max(c0v, c1v, c2v, c3v);
    if (pvMax < vLo || pvMin > vHi) continue;

    matchedPrims.push(p);

    // Handle thin filled rectangle bars as a single centerline segment
    const puSpan = puMax - puMin;
    const pvSpan = pvMax - pvMin;
    if (p.isFilled && p.segs.length <= 5) {
      if (pvSpan <= fh * 0.18 && puSpan >= minBarLen && puSpan <= maxBarLen) {
        const vm = (pvMin + pvMax) / 2;
        uBars.push({
          u1: puMin, v1: vm, u2: puMax, v2: vm, len: puSpan,
          uMin: puMin, uMax: puMax, vMin: vm, vMax: vm, uMid: (puMin + puMax) / 2, vMid: vm,
        });
        continue;
      }
      if (puSpan <= fh * 0.18 && pvSpan >= minBarLen && pvSpan <= maxBarLen) {
        const um = (puMin + puMax) / 2;
        vBars.push({
          u1: um, v1: pvMin, u2: um, v2: pvMax, len: pvSpan,
          uMin: um, uMax: um, vMin: pvMin, vMax: pvMax, uMid: um, vMid: (pvMin + pvMax) / 2,
        });
        continue;
      }
    }

    for (const [x1, y1, x2, y2] of p.segs) {
      const ls = toLocalSeg(x1, y1, x2, y2, ux, uy, vx, vy);
      if (ls.len < minBarLen || ls.len > maxBarLen) continue;
      if (ls.uMid < uLo || ls.uMid > uHi || ls.vMid < vLo || ls.vMid > vHi) continue;
      const du = Math.abs(ls.u2 - ls.u1);
      const dv = Math.abs(ls.v2 - ls.v1);
      if (dv <= Math.max(0.45, ls.len * 0.16)) {
        uBars.push(ls);
      } else if (du <= Math.max(0.45, ls.len * 0.16)) {
        vBars.push(ls);
      } else {
        diagSegs.push(ls);
      }
    }
  }

  return { uBars, vBars, diagSegs, matchedPrims };
}

/**
 * Detects a CAD vector-drawn symbol sitting inside the inter-span gap between two collinear text spans.
 * Handles SolidWorks / AutoCAD / Creo Chinese TrueType drawings (SimSun / FangSong / STFangsong)
 * where `±`, `Ø`, or `×` is emitted as vector strokes instead of a Unicode text glyph, across all orientations!
 */
export function detectVectorGapSymbol(
  probe: VectorGapProbe,
  primitives: readonly FrameVectorPrimitive[],
): '±' | 'Ø' | '*' | null {
  if (!primitives.length) return null;
  const fh = Math.max(4, probe.fontHeight);
  const gap = probe.nextStartU - probe.prevEndU;
  if (gap < fh * 0.14 || gap > fh * 1.85) return null;

  const uLo = probe.prevEndU - fh * 0.22;
  const uHi = probe.nextStartU + fh * 0.22;
  const vLo = probe.baseV - fh * 0.3;
  const vHi = probe.baseV + fh * 1.08;

  const { uBars, vBars, diagSegs, matchedPrims } = extractLocalBarSegments(
    primitives,
    uLo,
    uHi,
    vLo,
    vHi,
    probe.ux,
    probe.uy,
    probe.vx,
    probe.vy,
    fh,
  );
  if (!matchedPrims.length) return null;

  // 1. Check for vector-drawn '±': a '+' cross (uPlus + vPlus) stacked above a parallel '-' bar (uMinus)
  if (uBars.length >= 2 && vBars.length >= 1) {
    for (let i = 0; i < uBars.length; i++) {
      const uPlus = uBars[i];
      // Find a perpendicular v-bar crossing uPlus near its horizontal center
      const vPlus = vBars.find((vb) => {
        const ratio = vb.len / Math.max(0.1, uPlus.len);
        if (ratio < 0.5 || ratio > 1.85) return false;
        if (Math.abs(vb.uMid - uPlus.uMid) > Math.max(0.85, uPlus.len * 0.36)) return false;
        if (vb.vMin > uPlus.vMid + fh * 0.12 || vb.vMax < uPlus.vMid - fh * 0.12) return false;
        return true;
      });
      if (!vPlus) continue;

      // Find a parallel '-' bar directly below '+' (smaller v in ascender direction)
      const hasMinusBar = uBars.some((uMinus, j) => {
        if (j === i) return false;
        const deltaV = uPlus.vMid - uMinus.vMid;
        if (deltaV < Math.max(0.65, uPlus.len * 0.35)) return false;
        if (deltaV > Math.max(uPlus.len * 1.9, fh * 0.8)) return false;
        if (Math.abs(uMinus.uMid - uPlus.uMid) > Math.max(0.95, uPlus.len * 0.44)) return false;
        const lenRatio = uMinus.len / Math.max(0.1, uPlus.len);
        return lenRatio >= 0.55 && lenRatio <= 1.75;
      });
      if (hasMinusBar) {
        return '±';
      }
    }
  }

  // 2. Check for vector-drawn 'Ø' inside the gap (e.g. "4-" + [vector Ø] + "10")
  if (probe.allowDiameter && (probe.orientation === 0 || probe.orientation === 270)) {
    const segs = matchedPrims.flatMap((p) => p.segs);
    if (segs.length >= 5 && isVectorGlyphDiameterSymbol(segs, probe.orientation)) {
      return 'Ø';
    }
  }

  // 3. Check for vector-drawn '×' inside the gap (e.g. "4" + [vector ×] + "Ø10")
  if (probe.allowMultiply && diagSegs.length >= 2) {
    for (let i = 0; i < diagSegs.length; i++) {
      const a = diagSegs[i];
      const angA = (Math.atan2(Math.abs(a.v2 - a.v1), Math.abs(a.u2 - a.u1)) * 180) / Math.PI;
      if (angA < 25 || angA > 65) continue;
      const slopeSignA = Math.sign((a.u2 - a.u1) * (a.v2 - a.v1));
      for (let j = i + 1; j < diagSegs.length; j++) {
        const b = diagSegs[j];
        const angB = (Math.atan2(Math.abs(b.v2 - b.v1), Math.abs(b.u2 - b.u1)) * 180) / Math.PI;
        if (angB < 25 || angB > 65) continue;
        const slopeSignB = Math.sign((b.u2 - b.u1) * (b.v2 - b.v1));
        if (slopeSignA * slopeSignB >= 0) continue;
        const lenRatio = a.len / Math.max(0.1, b.len);
        if (lenRatio < 0.65 || lenRatio > 1.55) continue;
        if (
          Math.abs(a.uMid - b.uMid) <= Math.max(0.8, a.len * 0.3) &&
          Math.abs(a.vMid - b.vMid) <= Math.max(0.8, a.len * 0.3)
        ) {
          return '*';
        }
      }
    }
  }

  return null;
}

/**
 * Detects a vector-drawn leading '+' or '-' sign immediately preceding a numeric tolerance span
 * (e.g. stacked asymmetric tolerances where SolidWorks strokes '+' / '-' separately from digits).
 */
export function detectLeadingVectorSign(
  span: { ox: number; oy: number; ux: number; uy: number; vx: number; vy: number; fontHeight: number },
  primitives: readonly FrameVectorPrimitive[],
): '+' | '-' | null {
  if (!primitives.length) return null;
  const fh = Math.max(3.5, span.fontHeight);
  const startU = span.ox * span.ux + span.oy * span.uy;
  const baseV = span.ox * span.vx + span.oy * span.vy;
  const uLo = startU - fh * 1.15;
  const uHi = startU + fh * 0.15;
  const vLo = baseV - fh * 0.15;
  const vHi = baseV + fh * 0.95;

  const { uBars, vBars } = extractLocalBarSegments(
    primitives,
    uLo,
    uHi,
    vLo,
    vHi,
    span.ux,
    span.uy,
    span.vx,
    span.vy,
    fh,
  );
  if (!uBars.length) return null;

  for (const ub of uBars) {
    if (ub.uMax > startU + fh * 0.12 || startU - ub.uMax > fh * 0.72) continue;
    const vCross = vBars.find(
      (vb) =>
        vb.len / Math.max(0.1, ub.len) >= 0.55 &&
        vb.len / Math.max(0.1, ub.len) <= 1.8 &&
        Math.abs(vb.uMid - ub.uMid) <= Math.max(0.75, ub.len * 0.35) &&
        vb.vMin <= ub.vMid + fh * 0.1 &&
        vb.vMax >= ub.vMid - fh * 0.1,
    );
    if (vCross) return '+';
  }

  // Standalone centered '-' bar
  const midV = baseV + fh * 0.38;
  const minusBar = uBars.find(
    (ub) =>
      ub.uMax <= startU + fh * 0.1 &&
      startU - ub.uMax <= fh * 0.65 &&
      ub.len >= fh * 0.2 &&
      ub.len <= fh * 0.72 &&
      Math.abs(ub.vMid - midV) <= fh * 0.32,
  );
  return minusBar ? '-' : null;
}

/**
 * Detects a CAD vector-drawn key-characteristic triangle ('▽' hollow SC or '▼' solid filled CC)
 * immediately preceding (or centered directly above) a dimension text box or GD&T frame.
 */
export function detectLeadingVectorKeyTriangle(
  textBbox: Rect,
  orientation: 0 | 90 | 180 | 270,
  fontHeight: number,
  primitives: readonly FrameVectorPrimitive[],
): { symbol: '▽' | '▼'; bbox: Rect } | null {
  if (!primitives.length || (orientation !== 0 && orientation !== 270)) return null;
  const fh = Math.max(4, fontHeight);

  // Two candidate ROIs: (1) inline leading before dimension, (2) centered directly above dimension
  const rois: Array<{ roi: Rect; priority: number }> =
    orientation === 0
      ? [
          {
            roi: {
              x: textBbox.x - fh * 1.95,
              y: textBbox.y - fh * 0.55,
              width: fh * 2.2,
              height: textBbox.height + fh * 1.1,
            },
            priority: 0,
          },
          {
            roi: {
              x: textBbox.x - fh * 0.3,
              y: textBbox.y - fh * 1.85,
              width: textBbox.width + fh * 0.6,
              height: fh * 2.0,
            },
            priority: 1,
          },
        ]
      : [
          {
            roi: {
              x: textBbox.x - fh * 0.55,
              y: textBbox.y + textBbox.height - fh * 0.25,
              width: textBbox.width + fh * 1.1,
              height: fh * 2.2,
            },
            priority: 0,
          },
          {
            roi: {
              x: textBbox.x - fh * 1.85,
              y: textBbox.y - fh * 0.3,
              width: fh * 2.0,
              height: textBbox.height + fh * 0.6,
            },
            priority: 1,
          },
        ];

  const maxPrimSpan = fh * 1.65;
  let bestHit: { symbol: '▽' | '▼'; bbox: Rect; score: number } | null = null;

  for (const { roi, priority } of rois) {
    const rx1 = roi.x + roi.width;
    const ry1 = roi.y + roi.height;
    const nearby: FrameVectorPrimitive[] = [];
    for (const p of primitives) {
      if (p.x2 < roi.x || p.x > rx1 || p.y2 < roi.y || p.y > ry1) continue;
      if (p.x2 - p.x > maxPrimSpan || p.y2 - p.y > maxPrimSpan) continue;
      nearby.push(p);
    }
    if (!nearby.length) continue;

    // Group overlapping/touching primitives (handles both 3-segment stroked ▽ and filled+stroked ▼)
    const mergeMargin = Math.max(0.8, fh * 0.08);
    const used = new Uint8Array(nearby.length);
    for (let i = 0; i < nearby.length; i++) {
      if (used[i]) continue;
      used[i] = 1;
      const group: FrameVectorPrimitive[] = [nearby[i]];
      let gx0 = nearby[i].x;
      let gy0 = nearby[i].y;
      let gx1 = nearby[i].x2;
      let gy1 = nearby[i].y2;
      let expanded = true;
      while (expanded) {
        expanded = false;
        for (let j = 0; j < nearby.length; j++) {
          if (used[j]) continue;
          const p = nearby[j];
          if (
            p.x <= gx1 + mergeMargin &&
            p.x2 >= gx0 - mergeMargin &&
            p.y <= gy1 + mergeMargin &&
            p.y2 >= gy0 - mergeMargin
          ) {
            used[j] = 1;
            group.push(p);
            if (p.x < gx0) gx0 = p.x;
            if (p.y < gy0) gy0 = p.y;
            if (p.x2 > gx1) gx1 = p.x2;
            if (p.y2 > gy1) gy1 = p.y2;
            expanded = true;
          }
        }
      }

      const gw = gx1 - gx0;
      const gh = gy1 - gy0;
      const maxDim = Math.max(gw, gh);
      if (maxDim < fh * 0.42 || maxDim > fh * 1.55) continue;

      const isFilled = group.some((g) => g.isFilled);
      const segs = group.flatMap((g) => g.segs);
      const sym = classifyVectorGlyphKeyTriangle(segs, isFilled, orientation);
      if (!sym) continue;

      let gap = 0;
      if (priority === 0) {
        gap =
          orientation === 0
            ? textBbox.x - gx1
            : gy0 - (textBbox.y + textBbox.height);
        if (gap < -fh * 0.25 || gap > fh * 1.15) continue;
        const crossOk =
          orientation === 0
            ? Math.abs((gy0 + gy1) / 2 - (textBbox.y + textBbox.height / 2)) <=
              Math.max(fh * 0.65, textBbox.height * 0.6)
            : Math.abs((gx0 + gx1) / 2 - (textBbox.x + textBbox.width / 2)) <=
              Math.max(fh * 0.65, textBbox.width * 0.6);
        if (!crossOk) continue;
      } else {
        // Above ROI: must sit directly above textBbox without intersecting it
        gap =
          orientation === 0
            ? textBbox.y - gy1
            : textBbox.x - gx1;
        if (gap < -fh * 0.15 || gap > fh * 0.95) continue;
        const alongCenterOk =
          orientation === 0
            ? (gx0 + gx1) / 2 >= textBbox.x - fh * 0.2 &&
              (gx0 + gx1) / 2 <= textBbox.x + textBbox.width + fh * 0.2
            : (gy0 + gy1) / 2 >= textBbox.y - fh * 0.2 &&
              (gy0 + gy1) / 2 <= textBbox.y + textBbox.height + fh * 0.2;
        if (!alongCenterOk) continue;
      }

      const score = priority * 100 + Math.abs(gap);
      if (!bestHit || score < bestHit.score) {
        bestHit = { symbol: sym, bbox: { x: gx0, y: gy0, width: gw, height: gh }, score };
      }
    }
  }

  return bestHit ? { symbol: bestHit.symbol, bbox: bestHit.bbox } : null;
}

/**
 * Extracts multi-compartment GD&T feature control frames, compact symbol primitives,
 * axis segments, and a coarse drawing-geometry ink grid in a single PDF operator-list pass.
 */
export async function extractPageVectorGeometry(
  page: PDFPageProxy,
  viewportTransform: readonly number[],
  pageWidth = 0,
  pageHeight = 0,
  options: { region?: Rect } = {},
): Promise<PageVectorGeometry> {
  const hSegs: AxisHSegment[] = [];
  const vSegs: AxisVSegment[] = [];
  const primitives: FrameVectorPrimitive[] = [];
  const region = options.region;

  let inkGrid: PageInkGrid | undefined;
  if (!region && pageWidth > 0 && pageHeight > 0) {
    const cellSize = Math.max(6, Math.min(20, Math.round(Math.min(pageWidth, pageHeight) / 70)));
    const cols = Math.max(1, Math.ceil(pageWidth / cellSize));
    const rows = Math.max(1, Math.ceil(pageHeight / cellSize));
    inkGrid = { cellSize, cols, rows, counts: new Uint8Array(cols * rows) };
  }

  const maxGridSegLen = Math.max(pageWidth, pageHeight) * 0.72;
  const markGridSeg = (x1: number, y1: number, x2: number, y2: number) => {
    if (!inkGrid) return;
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len < 0.4 || len > maxGridSegLen) return;
    const cs = inkGrid.cellSize;
    const steps = Math.min(48, Math.max(1, Math.ceil(len / (cs * 0.7))));
    let prevCell = -1;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const c = Math.floor((x1 + (x2 - x1) * t) / cs);
      const r = Math.floor((y1 + (y2 - y1) * t) / cs);
      if (c < 0 || c >= inkGrid.cols || r < 0 || r >= inkGrid.rows) continue;
      const idx = r * inkGrid.cols + c;
      if (idx !== prevCell) {
        if (inkGrid.counts[idx] < 255) inkGrid.counts[idx]++;
        prevCell = idx;
      }
    }
  };

  const registerAxisSeg = (x1: number, y1: number, x2: number, y2: number) => {
    const dx = Math.abs(x2 - x1);
    const dy = Math.abs(y2 - y1);
    if (dy <= 0.8 && dx >= 2.5 && dx <= 460) {
      hSegs.push({ y: (y1 + y2) / 2, x1: Math.min(x1, x2), x2: Math.max(x1, x2) });
    } else if (dx <= 0.8 && dy >= 2.5 && dy <= 460) {
      vSegs.push({ x: (x1 + x2) / 2, y1: Math.min(y1, y2), y2: Math.max(y1, y2) });
    }
  };

  const registerRectBox = (m: readonly number[], x: number, y: number, w: number, h: number) => {
    const p0 = applyPt(m, x, y);
    const p1 = applyPt(m, x + w, y);
    const p2 = applyPt(m, x + w, y + h);
    const p3 = applyPt(m, x, y + h);
    const minX = Math.min(p0[0], p1[0], p2[0], p3[0]);
    const maxX = Math.max(p0[0], p1[0], p2[0], p3[0]);
    const minY = Math.min(p0[1], p1[1], p2[1], p3[1]);
    const maxY = Math.max(p0[1], p1[1], p2[1], p3[1]);
    const rw = maxX - minX;
    const rh = maxY - minY;
    if (
      region &&
      (maxX < region.x - 10 ||
        minX > region.x + region.width + 10 ||
        maxY < region.y - 10 ||
        minY > region.y + region.height + 10)
    ) {
      return;
    }
    if (rh <= 1.5 && rw >= 2.5 && rw <= 460) {
      hSegs.push({ y: (minY + maxY) / 2, x1: minX, x2: maxX });
      return;
    }
    if (rw <= 1.5 && rh >= 2.5 && rh <= 460) {
      vSegs.push({ x: (minX + maxX) / 2, y1: minY, y2: maxY });
      return;
    }
    if (rw >= 2.5 && rh >= 2.5 && rw <= 460 && rh <= 460) {
      registerAxisSeg(p0[0], p0[1], p1[0], p1[1]);
      registerAxisSeg(p1[0], p1[1], p2[0], p2[1]);
      registerAxisSeg(p2[0], p2[1], p3[0], p3[1]);
      registerAxisSeg(p3[0], p3[1], p0[0], p0[1]);
      markGridSeg(p0[0], p0[1], p1[0], p1[1]);
      markGridSeg(p1[0], p1[1], p2[0], p2[1]);
      markGridSeg(p2[0], p2[1], p3[0], p3[1]);
      markGridSeg(p3[0], p3[1], p0[0], p0[1]);
    }
  };

  const commitSubpath = (subSegs: SimpleSegment[], isFilled: boolean) => {
    if (!subSegs.length) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [x1, y1, x2, y2] of subSegs) {
      if (x1 < minX) minX = x1;
      if (x2 < minX) minX = x2;
      if (x1 > maxX) maxX = x1;
      if (x2 > maxX) maxX = x2;
      if (y1 < minY) minY = y1;
      if (y2 < minY) minY = y2;
      if (y1 > maxY) maxY = y1;
      if (y2 > maxY) maxY = y2;
    }
    const pw = maxX - minX;
    const ph = maxY - minY;
    if (
      region &&
      (maxX < region.x - 10 ||
        minX > region.x + region.width + 10 ||
        maxY < region.y - 10 ||
        minY > region.y + region.height + 10)
    ) {
      return;
    }

    if (isFilled && subSegs.length <= 5 && ph <= 1.5 && pw >= 2.5 && pw <= 460) {
      hSegs.push({ y: (minY + maxY) / 2, x1: minX, x2: maxX });
      markGridSeg(minX, (minY + maxY) / 2, maxX, (minY + maxY) / 2);
    } else if (isFilled && subSegs.length <= 5 && pw <= 1.5 && ph >= 2.5 && ph <= 460) {
      vSegs.push({ x: (minX + maxX) / 2, y1: minY, y2: maxY });
      markGridSeg((minX + maxX) / 2, minY, (minX + maxX) / 2, maxY);
    } else {
      for (const [x1, y1, x2, y2] of subSegs) {
        registerAxisSeg(x1, y1, x2, y2);
        markGridSeg(x1, y1, x2, y2);
      }
    }

    if (Math.max(pw, ph) >= 0.35 && Math.max(pw, ph) <= 68) {
      primitives.push({
        segs: subSegs,
        x: minX,
        y: minY,
        x2: maxX,
        y2: maxY,
        isFilled,
      });
    }
  };

  try {
    const { fnArray, argsArray } = await page.getOperatorList();
    let matrix = [1, 0, 0, 1, 0, 0];
    const stack: number[][] = [];

    for (let i = 0; i < fnArray.length; i++) {
      const op = fnArray[i];
      const a = argsArray[i];

      if (op === OPS.save) {
        stack.push(matrix);
      } else if (op === OPS.restore || op === OPS.paintFormXObjectEnd) {
        matrix = stack.pop() ?? matrix;
      } else if (op === OPS.transform && Array.isArray(a) && a.length >= 6) {
        matrix = multiplyMatrix(matrix, a);
      } else if (op === OPS.paintFormXObjectBegin) {
        stack.push(matrix);
        if (Array.isArray(a?.[0]) && a[0].length >= 6) {
          matrix = multiplyMatrix(matrix, a[0]);
        }
      } else if (op === OPS.rectangle && Array.isArray(a) && a.length >= 4) {
        const m = multiplyMatrix(viewportTransform, matrix);
        registerRectBox(m, a[0], a[1], a[2], a[3]);
      } else if (op === OPS.constructPath && Array.isArray(a) && a.length >= 2) {
        const m = multiplyMatrix(viewportTransform, matrix);
        let isFilled = false;
        let isStroked = false;
        let subSegs: SimpleSegment[] = [];
        let cx = 0;
        let cy = 0;
        let sx = 0;
        let sy = 0;

        const flushSub = () => {
          if (subSegs.length) {
            commitSubpath(subSegs, isFilled);
            subSegs = [];
          }
        };

        if (typeof a[0] === 'number') {
          // pdfjs-dist v5+/v6 DrawOPS format: [drawOpNumber, [Float32Array], Float32Array(minMax)]
          const drawOp = a[0];
          if (drawOp === OPS.endPath) continue;
          isFilled =
            drawOp === OPS.fill ||
            drawOp === OPS.eoFill ||
            drawOp === OPS.fillStroke ||
            drawOp === OPS.eoFillStroke ||
            drawOp === OPS.closeFillStroke;
          isStroked =
            drawOp === OPS.stroke ||
            drawOp === OPS.closeStroke ||
            drawOp === OPS.fillStroke ||
            drawOp === OPS.eoFillStroke ||
            drawOp === OPS.closeFillStroke;
          if (!isFilled && !isStroked) continue;

          const dataBuf = a[1]?.[0] as Float32Array | number[] | undefined;
          const minMax = a[2] as Float32Array | number[] | undefined;
          if (!dataBuf || !dataBuf.length) continue;

          // Only reject by outer minMax when a region crop doesn't intersect it —
          // NEVER reject full-page batched CAD paths because minMax > 360!
          if (region && minMax && minMax.length === 4) {
            const p1 = applyPt(m, minMax[0], minMax[1]);
            const p2 = applyPt(m, minMax[2], minMax[3]);
            const bx1 = Math.min(p1[0], p2[0]);
            const bx2 = Math.max(p1[0], p2[0]);
            const by1 = Math.min(p1[1], p2[1]);
            const by2 = Math.max(p1[1], p2[1]);
            if (
              bx2 < region.x - 10 ||
              bx1 > region.x + region.width + 10 ||
              by2 < region.y - 10 ||
              by1 > region.y + region.height + 10
            ) {
              continue;
            }
          }

          for (let k = 0; k < dataBuf.length; ) {
            const cmd = dataBuf[k++];
            if (cmd === 0) {
              flushSub();
              [cx, cy] = applyPt(m, dataBuf[k++], dataBuf[k++]);
              sx = cx;
              sy = cy;
            } else if (cmd === 1) {
              const [nx, ny] = applyPt(m, dataBuf[k++], dataBuf[k++]);
              subSegs.push([cx, cy, nx, ny]);
              cx = nx;
              cy = ny;
            } else if (cmd === 2) {
              const [x1, y1] = applyPt(m, dataBuf[k++], dataBuf[k++]);
              const [x2, y2] = applyPt(m, dataBuf[k++], dataBuf[k++]);
              const [x3, y3] = applyPt(m, dataBuf[k++], dataBuf[k++]);
              subSegs.push(...flattenCubic(cx, cy, x1, y1, x2, y2, x3, y3, 8));
              cx = x3;
              cy = y3;
            } else if (cmd === 3) {
              const [x1, y1] = applyPt(m, dataBuf[k++], dataBuf[k++]);
              const [x2, y2] = applyPt(m, dataBuf[k++], dataBuf[k++]);
              subSegs.push(...flattenQuad(cx, cy, x1, y1, x2, y2, 6));
              cx = x2;
              cy = y2;
            } else if (cmd === 4) {
              if (Math.hypot(cx - sx, cy - sy) > 0.05) subSegs.push([cx, cy, sx, sy]);
              cx = sx;
              cy = sy;
              flushSub();
            } else {
              break;
            }
          }
          flushSub();
        } else if (Array.isArray(a[0]) && a[1]) {
          // Legacy pdfjs-dist constructPath format
          const nextOp = fnArray[i + 1];
          if (nextOp === OPS.endPath) continue;
          isFilled =
            nextOp === OPS.fill ||
            nextOp === OPS.eoFill ||
            nextOp === OPS.fillStroke ||
            nextOp === OPS.eoFillStroke ||
            nextOp === OPS.closeFillStroke;
          isStroked =
            nextOp === OPS.stroke ||
            nextOp === OPS.closeStroke ||
            nextOp === OPS.fillStroke ||
            nextOp === OPS.eoFillStroke ||
            nextOp === OPS.closeFillStroke;
          if (!isFilled && !isStroked) continue;

          const subOps = a[0] as number[];
          const coords = a[1] as number[] | Float32Array;
          let ci = 0;
          for (const sub of subOps) {
            if (sub === OPS.moveTo) {
              flushSub();
              [cx, cy] = applyPt(m, coords[ci++], coords[ci++]);
              sx = cx;
              sy = cy;
            } else if (sub === OPS.lineTo) {
              const [nx, ny] = applyPt(m, coords[ci++], coords[ci++]);
              subSegs.push([cx, cy, nx, ny]);
              cx = nx;
              cy = ny;
            } else if (sub === OPS.curveTo) {
              const [x1, y1] = applyPt(m, coords[ci++], coords[ci++]);
              const [x2, y2] = applyPt(m, coords[ci++], coords[ci++]);
              const [x3, y3] = applyPt(m, coords[ci++], coords[ci++]);
              subSegs.push(...flattenCubic(cx, cy, x1, y1, x2, y2, x3, y3, 8));
              cx = x3;
              cy = y3;
            } else if (sub === OPS.curveTo2 || sub === OPS.curveTo3) {
              const [x1, y1] = applyPt(m, coords[ci++], coords[ci++]);
              const [x2, y2] = applyPt(m, coords[ci++], coords[ci++]);
              subSegs.push(...flattenQuad(cx, cy, x1, y1, x2, y2, 6));
              cx = x2;
              cy = y2;
            } else if (sub === OPS.closePath) {
              if (Math.hypot(cx - sx, cy - sy) > 0.05) subSegs.push([cx, cy, sx, sy]);
              cx = sx;
              cy = sy;
              flushSub();
            } else if (sub === OPS.rectangle) {
              flushSub();
              registerRectBox(m, coords[ci], coords[ci + 1], coords[ci + 2], coords[ci + 3]);
              ci += 4;
            }
          }
          flushSub();
        }
      }
    }
  } catch {
    // Non-fatal: return whatever frames were safely parsed
  }

  const mergedH = mergeAxisHSegments(hSegs);
  const mergedV = mergeAxisVSegments(vSegs);
  const frames = detectVectorGdtFramesFromPrimitives(mergedH, mergedV, primitives);
  return {
    frames,
    smallPrimitives: primitives,
    hSegs: mergedH,
    vSegs: mergedV,
    ...(inkGrid ? { inkGrid } : {}),
  };
}

/**
 * Extracts multi-compartment GD&T feature control frames from a PDF.js page operator list
 * and classifies Compartment 0 vector strokes into the exact 14 ISO/ASME special symbols
 * plus optional Compartment 1 vector Ø diameter zones.
 */
export async function extractVectorGdtFrames(
  page: PDFPageProxy,
  viewportTransform: readonly number[],
  options: { region?: Rect } = {},
): Promise<VectorGdtFrame[]> {
  const geom = await extractPageVectorGeometry(page, viewportTransform, 0, 0, options);
  return geom.frames;
}
