import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFPageProxy } from 'pdfjs-dist';
import type { Marker, MarkerDimension, MarkerStyle, Rect, ToleranceStandard } from '../types';
import {
  normalizeAsciiDigits,
  parseDimensionText,
} from './tolerance-rules';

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

function applyPoint(m: readonly number[], x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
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

/**
 * Extracts small rectangular vector boxes from PDF operator list that may be GD&T feature control frames.
 */
async function extractVectorControlFrames(
  page: PDFPageProxy,
  viewportTransform: readonly number[],
): Promise<Rect[]> {
  const frames: Rect[] = [];
  const hSegments: Array<{ y: number; x1: number; x2: number }> = [];
  const vSegments: Array<{ x: number; y1: number; y2: number }> = [];

  try {
    const { fnArray, argsArray } = await page.getOperatorList();
    let matrix = [1, 0, 0, 1, 0, 0];
    const stack: number[][] = [];
    const registerRect = (x: number, y: number, w: number, h: number) => {
      const m = multiplyMatrix(viewportTransform, matrix);
      const p1 = applyPoint(m, x, y);
      const p2 = applyPoint(m, x + w, y);
      const p3 = applyPoint(m, x + w, y + h);
      const p4 = applyPoint(m, x, y + h);
      const minX = Math.min(p1[0], p2[0], p3[0], p4[0]);
      const maxX = Math.max(p1[0], p2[0], p3[0], p4[0]);
      const minY = Math.min(p1[1], p2[1], p3[1], p4[1]);
      const maxY = Math.max(p1[1], p2[1], p3[1], p4[1]);
      const rw = maxX - minX;
      const rh = maxY - minY;
      // GD&T control frame compartments are compact rectangles (typically 5..36pt tall)
      if (
        (rh >= 5 && rh <= 36 && rw >= 8 && rw <= 240) ||
        (rw >= 5 && rw <= 36 && rh >= 8 && rh <= 240)
      ) {
        frames.push({ x: minX, y: minY, width: rw, height: rh });
      }
    };

    const registerSegment = (ax: number, ay: number, bx: number, by: number) => {
      const m = multiplyMatrix(viewportTransform, matrix);
      const p1 = applyPoint(m, ax, ay);
      const p2 = applyPoint(m, bx, by);
      const dx = Math.abs(p2[0] - p1[0]);
      const dy = Math.abs(p2[1] - p1[1]);
      if (dy < 0.8 && dx >= 7 && dx <= 220) {
        hSegments.push({ y: (p1[1] + p2[1]) / 2, x1: Math.min(p1[0], p2[0]), x2: Math.max(p1[0], p2[0]) });
      } else if (dx < 0.8 && dy >= 5 && dy <= 38) {
        vSegments.push({ x: (p1[0] + p2[0]) / 2, y1: Math.min(p1[1], p2[1]), y2: Math.max(p1[1], p2[1]) });
      }
    };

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
        if (Array.isArray(a?.[0])) matrix = multiplyMatrix(matrix, a[0]);
      } else if (op === OPS.rectangle && Array.isArray(a) && a.length >= 4) {
        registerRect(a[0], a[1], a[2], a[3]);
      } else if (op === OPS.constructPath && Array.isArray(a) && a.length >= 2) {
        const ops = a[0] as number[] | undefined;
        const coords = a[1] as number[] | Float32Array | undefined;
        if (!ops || !coords) continue;
        let ci = 0;
        let curPts: [number, number][] = [];
        const flushPoly = () => {
          for (let pi = 1; pi < curPts.length; pi++) {
            registerSegment(curPts[pi - 1][0], curPts[pi - 1][1], curPts[pi][0], curPts[pi][1]);
          }
          if (curPts.length >= 4 && curPts.length <= 6) {
            let minX = Infinity;
            let maxX = -Infinity;
            let minY = Infinity;
            let maxY = -Infinity;
            for (const [px, py] of curPts) {
              if (px < minX) minX = px;
              if (px > maxX) maxX = px;
              if (py < minY) minY = py;
              if (py > maxY) maxY = py;
            }
            const rw = maxX - minX;
            const rh = maxY - minY;
            if (rw > 2 && rh > 2) {
              const onBorder = curPts.every(
                ([px, py]) =>
                  (Math.abs(px - minX) < 1.2 || Math.abs(px - maxX) < 1.2) &&
                  (Math.abs(py - minY) < 1.2 || Math.abs(py - maxY) < 1.2),
              );
              if (onBorder) registerRect(minX, minY, rw, rh);
            }
          }
          curPts = [];
        };
        for (const sub of ops) {
          if (sub === OPS.moveTo) {
            flushPoly();
            curPts.push([coords[ci], coords[ci + 1]]);
            ci += 2;
          } else if (sub === OPS.lineTo) {
            curPts.push([coords[ci], coords[ci + 1]]);
            ci += 2;
          } else if (sub === OPS.curveTo) {
            ci += 6;
            curPts = [];
          } else if (sub === OPS.curveTo2 || sub === OPS.curveTo3) {
            ci += 4;
            curPts = [];
          } else if (sub === OPS.closePath) {
            if (curPts.length >= 3) curPts.push(curPts[0]);
            flushPoly();
          } else if (sub === OPS.rectangle) {
            flushPoly();
            registerRect(coords[ci], coords[ci + 1], coords[ci + 2], coords[ci + 3]);
            ci += 4;
          }
        }
        flushPoly();
      }
    }

    // Reconstruct CAD GD&T feature control frames drawn as separate horizontal + vertical line segments
    if (hSegments.length >= 2 && vSegments.length >= 3 && hSegments.length <= 4000) {
      for (let i = 0; i < hSegments.length; i++) {
        const top = hSegments[i];
        const wTop = top.x2 - top.x1;
        if (wTop < 16 || wTop > 180) continue;
        for (let j = i + 1; j < hSegments.length; j++) {
          const bot = hSegments[j];
          const dy = Math.abs(bot.y - top.y);
          if (dy < 6 || dy > 32) continue;
          if (Math.abs(bot.x1 - top.x1) > 2.2 || Math.abs(bot.x2 - top.x2) > 2.2) continue;
          const y1 = Math.min(top.y, bot.y);
          const y2 = Math.max(top.y, bot.y);
          const x1 = Math.min(top.x1, bot.x1);
          const x2 = Math.max(top.x2, bot.x2);
          // Count vertical bars spanning y1..y2 inside [x1, x2] — a 2-compartment GD&T frame has >=3 vertical bars
          let verticalBars = 0;
          for (const v of vSegments) {
            if (
              v.x >= x1 - 2 &&
              v.x <= x2 + 2 &&
              Math.abs(v.y1 - y1) <= 2.2 &&
              Math.abs(v.y2 - y2) <= 2.2
            ) {
              verticalBars++;
            }
          }
          if (verticalBars >= 3) {
            frames.push({ x: x1, y: y1, width: x2 - x1, height: y2 - y1 });
          }
        }
      }
    }
  } catch {
    // Non-fatal: operator list inspection is a best-effort enhancer for vector GD&T frames.
  }
  return frames;
}

/**
 * Checks whether a numeric text span sits inside a multi-compartment GD&T feature control frame
 * (even if the CAD exported the flatness/position symbol as pure strokes rather than Unicode).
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
  text: string;
  orientation: 0 | 90 | 180 | 270;
  ux: number;
  uy: number;
  vx: number;
  vy: number;
  fontHeight: number;
  fullBbox: Rect;
}

function projectUV(x: number, y: number, ux: number, uy: number, vx: number, vy: number): [number, number] {
  return [x * ux + y * uy, x * vx + y * vy];
}

function isSignedToleranceToken(str: string): boolean {
  const n = normalizeAsciiDigits(str.trim());
  return /^[+-]\s*\d+(?:\.\d+)?$/.test(n) || /^0(?:\.0+)?$/.test(n) || /^-0(?:\.0+)?$/.test(n);
}

/**
 * Pure clustering & parsing pipeline over extracted spans (exported for direct unit testing).
 */
export function buildVectorDimensionCandidates(
  pageNumber: number,
  pageWidth: number,
  pageHeight: number,
  spans: VectorTextSpan[],
  frames: Rect[],
  standard: ToleranceStandard,
  options: { gdtBlank?: boolean } = {},
): VectorDimensionCandidate[] {
  if (!spans.length) return [];

  // 1. Identify non-dimension zones (title block, revision history, technical notes) for Auto-Balloon filtering
  const exclusionZones = detectNonDimensionZones(spans, pageWidth, pageHeight);

  // 2. Group collinear inline spans along the same baseline (e.g. "[3]" + "1190.1±1.5", "▽" + "426.50")
  const used = new Set<number>();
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
    let cur = first;
    const [curU0, curV0] = projectUV(cur.ox, cur.oy, cur.ux, cur.uy, cur.vx, cur.vy);
    let tailU = curU0 + cur.advance;

    // Greedily merge immediate collinear neighbors along reading direction
    for (const { s: next, idx: nextIdx } of indexed) {
      if (used.has(nextIdx) || next.orientation !== first.orientation) continue;
      const maxH = Math.max(cur.fontHeight, next.fontHeight);
      const minH = Math.min(cur.fontHeight, next.fontHeight);
      // Do not inline-merge stacked sub/superscript tolerances or mismatched-scale spans
      if (minH < maxH * 0.72 && isSignedToleranceToken(next.str)) continue;
      if (minH < maxH * 0.62) continue;
      const [nu, nv] = projectUV(next.ox, next.oy, first.ux, first.uy, first.vx, first.vy);
      const dv = Math.abs(nv - curV0);
      const gap = nu - tailU;
      if (dv <= maxH * 0.35 && gap >= -maxH * 0.35 && gap <= maxH * 0.95) {
        // Avoid merging two completely separate plain dimensions that happen to sit side-by-side
        const combinedPreview = `${group.map((g) => g.str).join('')}${gap > maxH * 0.25 ? ' ' : ''}${next.str}`;
        const prevTrim = group[group.length - 1].str.trim();
        const nextTrim = next.str.trim();
        // A leading "[N]" is always a prefix of a new dimension (or balloon), never a suffix
        if (nextTrim.startsWith('[')) continue;
        const prevIsPlainNum = /^\d+(?:\.\d+)?$/.test(normalizeAsciiDigits(prevTrim));
        const nextIsPlainNum = /^\d+(?:\.\d+)?$/.test(normalizeAsciiDigits(nextTrim));
        if (prevIsPlainNum && nextIsPlainNum && gap > maxH * 0.22) continue;
        if (combinedPreview.length > 48) continue;

        used.add(nextIdx);
        group.push(next);
        cur = next;
        tailU = Math.max(tailU, nu + next.advance);
      }
    }

    let text = '';
    for (let i = 0; i < group.length; i++) {
      if (i > 0) {
        const prev = group[i - 1];
        const curr = group[i];
        const [pu] = projectUV(prev.ox, prev.oy, first.ux, first.uy, first.vx, first.vy);
        const [cu] = projectUV(curr.ox, curr.oy, first.ux, first.uy, first.vx, first.vy);
        const gap = cu - (pu + prev.advance);
        if (gap > Math.max(prev.fontHeight, curr.fontHeight) * 0.22 && !text.endsWith(' ')) {
          text += ' ';
        }
      }
      text += group[i].str;
    }

    inlineClusters.push({
      spans: group,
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

  // 3. Attach stacked unilateral/asymmetric tolerances (+0.3 / -0, +1 / -2.5) to their host nominal cluster
  const consumedCluster = new Set<number>();
  const finalClusters: Array<TextCluster & { extraSpans?: VectorTextSpan[] }> = [];

  for (let i = 0; i < inlineClusters.length; i++) {
    if (consumedCluster.has(i)) continue;
    const host = inlineClusters[i];
    const hostNorm = normalizeAsciiDigits(host.text);
    // Consider clusters that look like a nominal without ±, OR nominal with one half-attached tolerance (e.g. OCR "[3]0.7-0")
    const looksLikeNominal =
      !hostNorm.includes('±') &&
      /^(?:\[\d+\]\s*|[▽▼]\s*)?(?:[a-z]\s+)?(?:\d+\*(?:\d+-)?)?(?:S?Ø|SR|R|M|C)?\d+(?:\.\d+)?$/.test(
        hostNorm,
      );
    const halfTolMatch =
      !looksLikeNominal && !hostNorm.includes('±')
        ? hostNorm.match(
            /^((?:\[\d+\]\s*|[▽▼]\s*)?(?:[a-z]\s+)?(?:\d+\*(?:\d+-)?)?(?:S?Ø|SR|R|M|C)?\d+(?:\.\d+)?)\s*([+-]\d+(?:\.\d+)?)$/,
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

      const nearbyTols: Array<{ idx: number; cluster: TextCluster; vOffset: number; uGap: number }> = [];
      for (let j = 0; j < inlineClusters.length; j++) {
        if (i === j || consumedCluster.has(j)) continue;
        const cand = inlineClusters[j];
        if (cand.orientation !== host.orientation) continue;
        if (!isSignedToleranceToken(cand.text)) continue;
        if (cand.fontHeight > host.fontHeight * 1.25) continue;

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
        const minUGap = halfTolMatch ? -host.fontHeight * 2.4 : -host.fontHeight * 0.6;
        if (
          uGap >= minUGap &&
          uGap <= host.fontHeight * 2.2 &&
          cu >= hostStartU - host.fontHeight * 0.5 &&
          Math.abs(vOffset) <= host.fontHeight * 1.85
        ) {
          nearbyTols.push({ idx: j, cluster: cand, vOffset, uGap });
        }
      }

      if (halfTolMatch && nearbyTols.length >= 1) {
        nearbyTols.sort((a, b) => Math.abs(a.uGap) - Math.abs(b.uGap));
        const mate = nearbyTols[0];
        if (/[+-]/.test(normalizeAsciiDigits(mate.cluster.text))) {
          consumedCluster.add(mate.idx);
          finalClusters.push({
            ...host,
            text: `${halfTolMatch[1]} ${mate.cluster.text} ${halfTolMatch[2]}`,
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
        const hasSign = pair.some((p) => /[+-]/.test(normalizeAsciiDigits(p.cluster.text)));
        const verticalSep = Math.abs(pair[0].vOffset - pair[1].vOffset);
        if (hasSign && verticalSep >= host.fontHeight * 0.25) {
          // Order upper deviation first (larger vOffset along ascender direction)
          pair.sort((a, b) => b.vOffset - a.vOffset);
          consumedCluster.add(pair[0].idx);
          consumedCluster.add(pair[1].idx);
          const extra = [...pair[0].cluster.spans, ...pair[1].cluster.spans];
          finalClusters.push({
            ...host,
            text: `${host.text} ${pair[0].cluster.text} ${pair[1].cluster.text}`,
            extraSpans: extra,
            fullBbox: unionRects([host.fullBbox, pair[0].cluster.fullBbox, pair[1].cluster.fullBbox]),
          });
          continue;
        }
      }
    }

    finalClusters.push(host);
  }

  // 4. Parse each cluster into a structured dimension candidate & compute clipped highlightBbox
  const candidates: VectorDimensionCandidate[] = [];
  let seq = 0;

  for (const cluster of finalClusters) {
    // Check if this cluster sits inside a vector GD&T feature control frame
    const singleNumeric =
      cluster.spans.length === 1 && /^\s*(?:Ø)?\d+(?:\.\d+)?\s*$/.test(normalizeAsciiDigits(cluster.text));
    const gdtFrame = singleNumeric ? matchesGdtControlFrame(cluster.spans[0], frames) : null;

    const parsed = parseDimensionText(cluster.text, standard, {
      forceGdt: Boolean(gdtFrame),
      gdtSymbol: gdtFrame ? '⏥' : undefined,
      gdtBlank: options.gdtBlank,
    });
    if (!parsed) continue;

    // Compute highlightBbox excluding leading [N] / ▽ prefix and trailing Chinese notes (Image 4 style!)
    const highlightBbox = computeClippedHighlightRect(
      cluster,
      parsed.bodyStartIndex,
      parsed.bodyEndIndex,
      gdtFrame,
    );

    const excludedFromAuto = isExcludedFromAuto(
      cluster.text,
      cluster.fullBbox,
      pageWidth,
      pageHeight,
      exclusionZones,
    );

    const dimension: MarkerDimension = {
      ...parsed.dimension,
      bbox: highlightBbox,
    };

    candidates.push({
      id: `vec-p${pageNumber}-${++seq}`,
      page: pageNumber,
      rawText: cluster.text,
      dimension,
      fullBbox: gdtFrame ? unionRects([cluster.fullBbox, gdtFrame]) : cluster.fullBbox,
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
  if (ch === 'Ø' || ch === '∅' || ch === 'Φ' || ch === 'φ' || ch === '▽' || ch === '▼') return 0.76;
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
      const prev = cluster.spans[i - 1];
      const [pu] = projectUV(prev.ox, prev.oy, cluster.ux, cluster.uy, cluster.vx, cluster.vy);
      const [cu] = projectUV(span.ox, span.oy, cluster.ux, cluster.uy, cluster.vx, cluster.vy);
      const gap = cu - (pu + prev.advance);
      if (gap > Math.max(prev.fontHeight, span.fontHeight) * 0.22) {
        charPos += 1;
      }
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

function detectNonDimensionZones(
  spans: VectorTextSpan[],
  pageWidth: number,
  pageHeight: number,
): Rect[] {
  const zones: Rect[] = [];

  // 1. Title block & unindicated tolerance table: strictly short table header cells in the bottom-right quadrant.
  // Avoid matching long technical-requirement sentences on the left side that mention "未注尺寸/未注公差".
  const titleAnchors = spans.filter((s) => {
    const trimmed = s.str.trim();
    if (trimmed.length > 18) return false;
    if (s.bbox.x < pageWidth * 0.36 || s.bbox.y < pageHeight * 0.66) return false;
    return /^(?:未注公差|未注尺寸|未标尺寸|金属件公差|塑胶件公差|零件名称|零件图号|第一视角投影|所有尺寸为公制|材料\/|表面处理|设计\/|制图\/|审核\/|批准\/|图幅\/|比例\/|版本\/|页码)/.test(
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
    // Keep top padding tight (4pt) so dimensions sitting directly above the title block (e.g. 1087.05) stay captured.
    const left = Math.max(pageWidth * 0.36, minX - 28);
    const top = Math.max(pageHeight * 0.65, minY - 6);
    zones.push({
      x: left,
      y: top,
      width: pageWidth - left,
      height: pageHeight - top,
    });
  }

  // 2. Revision history table: short header cells near the top edge, tightly bounded to actual revision rows.
  const revAnchors = spans.filter(
    (s) =>
      s.str.trim().length <= 28 &&
      s.bbox.y <= pageHeight * 0.14 &&
      /变更记录|REVISION\s*HISTORY/.test(s.str),
  );
  if (revAnchors.length) {
    const revStartY = Math.min(...revAnchors.map((a) => a.bbox.y));
    const revMinX = Math.min(...revAnchors.map((a) => a.bbox.x));
    const revMaxX = Math.max(...revAnchors.map((a) => a.bbox.x + a.bbox.width));
    // Find actual revision table rows below the header (dates, version letters, revision headers) within top 15% of page
    const revRows = spans.filter(
      (s) =>
        s.bbox.y >= revStartY - 4 &&
        s.bbox.y <= pageHeight * 0.15 &&
        s.bbox.x >= Math.max(0, revMinX - 180) &&
        s.bbox.x <= Math.min(pageWidth, revMaxX + 260) &&
        (/\d{4}\/\d{1,2}\/\d{1,2}/.test(s.str) ||
          /序号|修改内容|修改日期|版本|修改人|审核|初版|量产|公差调整|定位筋/.test(s.str)),
    );
    const tableBottom = revRows.length
      ? Math.min(pageHeight * 0.16, Math.max(...revRows.map((r) => r.bbox.y + r.bbox.height)) + 4)
      : Math.min(pageHeight * 0.12, Math.max(...revAnchors.map((a) => a.bbox.y + a.bbox.height)) + 34);
    zones.push({
      x: 0,
      y: 0,
      width: pageWidth,
      height: tableBottom,
    });
  }

  // 3. Multi-line technical / test requirement prose paragraphs (tightly bounded horizontally to prose width)
  const noteAnchors = spans.filter(
    (s) =>
      /技术要求|测试要求/.test(s.str) ||
      (s.bbox.x < pageWidth * 0.25 &&
        s.bbox.y > pageHeight * 0.45 &&
        s.bbox.y < pageHeight * 0.88 &&
        /^(?:要求[：:]?|测试[：:]?|术)$/.test(s.str.trim())),
  );
  for (const anchor of noteAnchors) {
    const colLeft = Math.max(0, anchor.bbox.x - 18);
    const colMaxRight = Math.min(pageWidth, anchor.bbox.x + pageWidth * 0.36);
    const prose = spans.filter(
      (s) =>
        s.bbox.x >= colLeft &&
        s.bbox.x <= colMaxRight &&
        s.bbox.y >= anchor.bbox.y - 8 &&
        /[\u4e00-\u9fa5]{5,}/.test(s.str),
    );
    if (prose.length >= 3) {
      zones.push(expandRect(unionRects([anchor.bbox, ...prose.map((p) => p.bbox)]), 6));
      continue;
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
  const [textContent, frames] = await Promise.all([
    page.getTextContent(),
    extractVectorControlFrames(page, viewport.transform),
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

    const span: VectorTextSpan = {
      str: item.str,
      ox: tx[4],
      oy: tx[5],
      ux,
      uy,
      vx,
      vy,
      orientation: quantizeOrientation(ux, uy),
      advance,
      fontHeight,
      fontFamily: textContent.styles?.[item.fontName]?.fontFamily,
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
    frames,
    standard,
    options,
  );
  const autoCandidates = allCandidates.filter((c) => !c.excludedFromAuto);
  const digitTextItemCount = spans.filter((s) => /\d/.test(normalizeAsciiDigits(s.str))).length;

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
  const tolStr =
    tp !== null && tm !== null && tp === tm
      ? ` ±${tp}`
      : tp !== null || tm !== null
        ? ` +${tp ?? 0}/-${tm ?? 0}`
        : '';
  const textLen = nom.length + tolStr.length;
  const width = textLen * 0.56 * fontPt + padX * 2 + 2;
  return { width, height };
}

/**
 * Computes non-overlapping balloon marker positions for a list of auto-detected dimension candidates.
 * Guarantees balloons do not cover dimension text, leader lines never cut through sibling dimension
 * boxes or cross other leaders, and each balloon reserves breathing room for its paired dimension tag.
 */
export function buildAutoBalloonMarkers(
  candidates: VectorDimensionCandidate[],
  pageWidth: number,
  pageHeight: number,
  style: MarkerStyle,
  startNumber: number,
  existingMarkersOnPage: Marker[],
  createId: () => string,
): Marker[] {
  if (!candidates.length) return [];

  // Sort candidates in clean reading order (top-to-bottom bands of ~26pt, left-to-right within band)
  const ordered = [...candidates].sort((a, b) => {
    const bandA = Math.floor(a.highlightBbox.y / 26);
    const bandB = Math.floor(b.highlightBbox.y / 26);
    if (bandA !== bandB) return bandA - bandB;
    return a.highlightBbox.x - b.highlightBbox.x;
  });

  const effectiveStyle: MarkerStyle = style;
  const radius = Math.max(5, effectiveStyle.size / 2);
  const minCenterGap = radius * 2 + 4.5;
  const tagGap = Math.max(1.8, effectiveStyle.size * 0.16);

  const fixedExisting = existingMarkersOnPage.map((m) => ({
    x: m.x,
    y: m.y,
    r: Math.max(5, m.size / 2),
    bbox: m.dimension?.bbox ? expandRect(m.dimension.bbox, 1) : null,
    leader: m.dimension?.bbox
      ? computeLeaderLineSegment(m.x, m.y, Math.max(5, m.size / 2), m.dimension.bbox)
      : null,
  }));

  const placed: Array<{
    x: number;
    y: number;
    r: number;
    candIdx: number;
    axis: 'h' | 'v';
    leader: LeaderLineSegment | null;
    tagRect: Rect | null;
  }> = [];

  const captureBoxes = ordered.map((c) => expandRect(c.highlightBbox, 1.2));
  const fullBoxes = ordered.map((c) => expandRect(c.fullBbox, 1.4));
  const existingBoxes = fixedExisting
    .map((e) => e.bbox)
    .filter((b): b is Rect => b !== null);
  const result: Marker[] = [];
  let num = startNumber;

  for (let ci = 0; ci < ordered.length; ci++) {
    const c = ordered[ci];
    const b = c.highlightBbox;
    const cx = b.x + b.width / 2;
    const cy = b.y + b.height / 2;
    const isVertical = c.orientation === 90 || c.orientation === 270;
    const halfW = b.width / 2;
    const halfH = b.height / 2;
    const tagSz = estimateCompanionTagSize(c, effectiveStyle.size);

    // Build strictly orthogonal (90° perpendicular) probe positions along the 4 cardinal sides.
    // Every probe sits squarely within the box's horizontal or vertical projection band so leader
    // lines are ALWAYS strictly vertical or strictly horizontal — NEVER slanted/diagonal.
    const probes: Array<{ x: number; y: number; tier: number; axis: 'h' | 'v' }> = [];
    const baseDist = radius + 4.5;
    const distSteps = [0, radius * 1.05, radius * 2.1, radius * 3.2, radius * 4.5];

    // Optional in-band anchor offsets along the box edge (still 100% strictly perpendicular!)
    const hEdgeAnchors: number[] =
      b.width >= 16
        ? [cx, b.x + b.width * 0.24, b.x + b.width * 0.76]
        : [cx];
    const vEdgeAnchors: number[] =
      b.height >= 16
        ? [cy, b.y + b.height * 0.24, b.y + b.height * 0.76]
        : [cy];

    for (let si = 0; si < distSteps.length; si++) {
      const d = baseDist + distSteps[si];
      if (!isVertical) {
        // Horizontal text: Right & Left flanks first (cleanest on stacked ladders), then Above & Below
        for (let ai = 0; ai < vEdgeAnchors.length; ai++) {
          const ay = vEdgeAnchors[ai];
          probes.push({ x: cx + halfW + d, y: ay, tier: si * 3 + ai * 0.15 + 0, axis: 'h' });
          probes.push({ x: cx - halfW - d, y: ay, tier: si * 3 + ai * 0.15 + 0.08, axis: 'h' });
        }
        for (let ai = 0; ai < hEdgeAnchors.length; ai++) {
          const ax = hEdgeAnchors[ai];
          probes.push({ x: ax, y: cy - halfH - d, tier: si * 3 + 0.35 + ai * 0.12, axis: 'v' });
          probes.push({ x: ax, y: cy + halfH + d, tier: si * 3 + 0.4 + ai * 0.12, axis: 'v' });
        }
      } else {
        // Vertical text: Above & Below first, then Left & Right flanks
        for (let ai = 0; ai < hEdgeAnchors.length; ai++) {
          const ax = hEdgeAnchors[ai];
          probes.push({ x: ax, y: cy - halfH - d, tier: si * 3 + ai * 0.15 + 0, axis: 'v' });
          probes.push({ x: ax, y: cy + halfH + d, tier: si * 3 + ai * 0.15 + 0.08, axis: 'v' });
        }
        for (let ai = 0; ai < vEdgeAnchors.length; ai++) {
          const ay = vEdgeAnchors[ai];
          probes.push({ x: cx + halfW + d, y: ay, tier: si * 3 + 0.35 + ai * 0.12, axis: 'h' });
          probes.push({ x: cx - halfW - d, y: ay, tier: si * 3 + 0.4 + ai * 0.12, axis: 'h' });
        }
      }
    }

    let bestX = Math.max(radius + 3, Math.min(pageWidth - radius - 3, cx + halfW + baseDist));
    let bestY = Math.max(radius + 3, Math.min(pageHeight - radius - 3, cy));
    let bestAxis: 'h' | 'v' = isVertical ? 'v' : 'h';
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
      const excessLen = Math.max(0, leaderLen - radius * 2.0);

      // Strongly favor keeping balloons tight & close to their own capture box
      let penalty =
        probe.tier * 10.5 +
        leaderLen * 2.4 +
        excessLen * 4.2;
      if (outOfBounds) penalty += 320;
      // Penalize any clamp-induced slant so strict horizontal/vertical placement always wins
      if (seg && Math.abs(seg.x1 - seg.x2) > 0.25 && Math.abs(seg.y1 - seg.y2) > 0.25) {
        penalty += 450;
      }
      const circleRect: Rect = {
        x: px - radius - 1.5,
        y: py - radius - 1.5,
        width: (radius + 1.5) * 2,
        height: (radius + 1.5) * 2,
      };

      // 1. Balloon-to-balloon clearance
      for (const p of fixedExisting) {
        const d = Math.hypot(px - p.x, py - p.y);
        const minSep = radius + p.r + 3.5;
        if (d < minSep) penalty += (minSep - d) * 65;
      }
      for (const p of placed) {
        const d = Math.hypot(px - p.x, py - p.y);
        if (d < minCenterGap) penalty += (minCenterGap - d) * 65;
        if (p.tagRect && rectsIntersect(circleRect, p.tagRect)) {
          penalty += 95;
        }
      }

      // 2. Balloon must NOT overlap any dimension text box
      for (let oi = 0; oi < fullBoxes.length; oi++) {
        if (rectsIntersect(circleRect, fullBoxes[oi])) penalty += 220;
      }
      for (const eb of existingBoxes) {
        if (rectsIntersect(circleRect, eb)) penalty += 220;
      }

      // 3. Leader line MUST NOT cross through ANY other dimension's capture box or another leader!
      if (seg) {
        for (let oi = 0; oi < captureBoxes.length; oi++) {
          if (oi === ci) continue;
          if (segmentIntersectsRect(seg.x1, seg.y1, seg.x2, seg.y2, captureBoxes[oi])) {
            penalty += 520;
          }
        }
        for (const eb of existingBoxes) {
          if (segmentIntersectsRect(seg.x1, seg.y1, seg.x2, seg.y2, eb)) {
            penalty += 420;
          }
        }
        for (const p of placed) {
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
            penalty += 180;
          }
        }
        for (const e of fixedExisting) {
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
            penalty += 150;
          }
        }
      }

      // 4. Evaluate companion tag slots glued to this balloon (Outward, Above, Below)
      // Cap tag penalty so minor tag crowding never pushes a balloon far away from its dimension!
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
      let chosenSlot: Rect | null = null;
      for (let ti = 0; ti < tagSlots.length; ti++) {
        const slot = tagSlots[ti];
        let sp = ti * 3;
        if (slot.x < 2 || slot.x + slot.width > pageWidth - 2 || slot.y < 2 || slot.y + slot.height > pageHeight - 2) {
          sp += 60;
        }
        for (let oi = 0; oi < captureBoxes.length; oi++) {
          if (rectsIntersect(slot, captureBoxes[oi])) sp += 55;
        }
        for (const p of placed) {
          const pr: Rect = { x: p.x - p.r - 1, y: p.y - p.r - 1, width: (p.r + 1) * 2, height: (p.r + 1) * 2 };
          if (rectsIntersect(slot, pr)) sp += 70;
          if (p.tagRect && rectsIntersect(slot, p.tagRect)) sp += 55;
          if (p.leader && segmentIntersectsRect(p.leader.x1, p.leader.y1, p.leader.x2, p.leader.y2, slot)) sp += 40;
        }
        if (sp < bestSlotPen) {
          bestSlotPen = sp;
          chosenSlot = slot;
        }
      }
      penalty += Math.min(34, bestSlotPen * 0.35);

      if (penalty < bestPenalty) {
        bestPenalty = penalty;
        bestX = px;
        bestY = py;
        bestAxis = probe.axis;
        bestLeader = seg;
        bestTagRect = chosenSlot;
      }
      if (bestPenalty < 18) break;
    }

    placed.push({
      x: bestX,
      y: bestY,
      r: radius,
      candIdx: ci,
      axis: bestAxis,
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

  // Axis-locked collision relaxation: only slides balloons outward along their orthogonal axis
  // (never tilting horizontal/vertical leaders into diagonals) and never introducing crossings.
  for (let iter = 0; iter < 10; iter++) {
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
          const push = (minCenterGap - d) * 0.6;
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
            fx += (a.x >= ownCx ? 1 : -1) * 4;
          } else {
            fy += (a.y >= ownCy ? 1 : -1) * 4;
          }
        }
      }
      if (Math.abs(fx) > 0.2 || Math.abs(fy) > 0.2) {
        const nx = a.axis === 'h' ? Math.max(radius + 3, Math.min(pageWidth - radius - 3, a.x + fx)) : a.x;
        const ny = a.axis === 'v' ? Math.max(radius + 3, Math.min(pageHeight - radius - 3, a.y + fy)) : a.y;
        const nextSeg = computeLeaderLineSegment(nx, ny, radius, ownBox);
        let createsCrossing = false;
        if (nextSeg) {
          for (let oi = 0; oi < captureBoxes.length; oi++) {
            if (oi === a.candIdx) continue;
            if (segmentIntersectsRect(nextSeg.x1, nextSeg.y1, nextSeg.x2, nextSeg.y2, captureBoxes[oi])) {
              createsCrossing = true;
              break;
            }
          }
        }
        if (!createsCrossing) {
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
