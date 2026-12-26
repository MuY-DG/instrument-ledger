import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFPageProxy } from 'pdfjs-dist';
import type { Rect } from '../types';
import type { OcrTextBox } from './ocr-provider';
import { extractVectorGdtFrames, type VectorGdtFrame } from './gdt-frames';
import {
  classifyVectorGlyphKeyTriangle,
  isVectorGlyphDiameterSymbol,
} from './gdt-symbols';

export type StrokeSegment = [number, number, number, number];

export interface CandidateVectorStroke {
  opIdx: number;
  segs: StrokeSegment[];
  x: number;
  y: number;
  x2: number;
  y2: number;
  w: number;
  h: number;
  isFilled: boolean;
  hasCurve: boolean;
}

export interface VectorStrokeGlyph {
  strokes: CandidateVectorStroke[];
  x: number;
  y: number;
  x2: number;
  y2: number;
  w: number;
  h: number;
  hasCurve: boolean;
  segCount: number;
  /** Geometrically identified symbol (e.g. 'Ø' diameter, '▽'/'▼' key characteristic) bypassing missing PP-OCRv4 dict entries */
  knownSymbol?: 'Ø' | '▽' | '▼';
  /** Optional GD&T frame compartment tag so runs never cross compartment dividers */
  gdtCompartmentKey?: string;
}

export interface VectorStrokeWordRun {
  angleDeg: 0 | 270;
  /** Characteristic glyph height along the cross-reading axis (pt) */
  fontHeight: number;
  members: VectorStrokeGlyph[];
  bbox: Rect;
  /** True for standalone single-digit glyphs (e.g. unilateral '0' tolerance) */
  single?: boolean;
}

export interface HorizontalColonMarker {
  x: number;
  x2: number;
  cy: number;
  h: number;
}

export interface VectorStrokePageSummary {
  width: number;
  height: number;
  totalPathCount: number;
  imageOpCount: number;
  candidateStrokes: CandidateVectorStroke[];
  glyphs: VectorStrokeGlyph[];
  runs: VectorStrokeWordRun[];
  horizontalColons: HorizontalColonMarker[];
  /** Multi-compartment vector GD&T feature control frames detected on this page */
  gdtFrames: VectorGdtFrame[];
  /**
   * True when the page is predominantly vector drawings containing clustered
   * stroked/outlined text runs (e.g. AutoCAD SHX fonts) rather than a raster scan.
   */
  isOutlinedVectorPage: boolean;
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
  steps = 6,
): StrokeSegment[] {
  const segs: StrokeSegment[] = [];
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
  steps = 5,
): StrokeSegment[] {
  const segs: StrokeSegment[] = [];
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

function overlap1D(a1: number, a2: number, b1: number, b2: number): number {
  return Math.max(0, Math.min(a2, b2) - Math.max(a1, b1));
}

function unionGlyphBounds(
  members: readonly { x: number; y: number; x2: number; y2: number }[],
): { x: number; y: number; x2: number; y2: number; w: number; h: number } {
  let x = Infinity;
  let y = Infinity;
  let x2 = -Infinity;
  let y2 = -Infinity;
  for (const m of members) {
    if (m.x < x) x = m.x;
    if (m.y < y) y = m.y;
    if (m.x2 > x2) x2 = m.x2;
    if (m.y2 > y2) y2 = m.y2;
  }
  return { x, y, x2, y2, w: x2 - x, h: y2 - y };
}

function unionBox(
  a: { x: number; y: number; x2: number; y2: number },
  b: { x: number; y: number; x2: number; y2: number },
): { x: number; y: number; x2: number; y2: number; w: number; h: number } {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const x2 = Math.max(a.x2, b.x2);
  const y2 = Math.max(a.y2, b.y2);
  return { x, y, x2, y2, w: x2 - x, h: y2 - y };
}

function rectsOverlap(
  ax: number,
  ay: number,
  ax2: number,
  ay2: number,
  r: Rect,
  pad = 0,
): boolean {
  return (
    ax <= r.x + r.width + pad &&
    ax2 >= r.x - pad &&
    ay <= r.y + r.height + pad &&
    ay2 >= r.y - pad
  );
}

/**
 * Extracts character-scale vector strokes from a PDF.js page operator list,
 * stripping long dimension/extension/leader/frame lines, filled CAD arrowheads,
 * and closed circular bolt holes/pins.
 *
 * Works with both pdfjs-dist v5+/v6 DrawOPS buffers and legacy constructPath arrays.
 */
export async function extractVectorStrokeSummary(
  page: PDFPageProxy,
  options: { region?: Rect } = {},
): Promise<VectorStrokePageSummary> {
  const vp = page.getViewport({ scale: 1 });
  const [opList, gdtFrames] = await Promise.all([
    page.getOperatorList(),
    extractVectorGdtFrames(page, vp.transform, { region: options.region }),
  ]);
  const region = options.region;

  let curM: number[] = [1, 0, 0, 1, 0, 0];
  const stack: number[][] = [];
  const candidateStrokes: CandidateVectorStroke[] = [];
  const deferredClosedCircles: CandidateVectorStroke[] = [];
  let totalPathCount = 0;
  let imageOpCount = 0;

  const { fnArray, argsArray } = opList;

  for (let i = 0; i < fnArray.length; i++) {
    const op = fnArray[i];
    const a = argsArray[i];

    if (op === OPS.save) {
      stack.push(curM);
    } else if (op === OPS.restore || op === OPS.paintFormXObjectEnd) {
      curM = stack.pop() ?? curM;
    } else if (op === OPS.transform && Array.isArray(a) && a.length >= 6) {
      curM = multiplyMatrix(curM, a);
    } else if (op === OPS.paintFormXObjectBegin) {
      stack.push(curM);
      if (Array.isArray(a?.[0]) && a[0].length >= 6) {
        curM = multiplyMatrix(curM, a[0]);
      }
    } else if (
      op === OPS.paintImageXObject ||
      op === OPS.paintInlineImageXObject ||
      op === OPS.paintImageXObjectRepeat
    ) {
      imageOpCount++;
    } else if (op === OPS.constructPath && Array.isArray(a) && a.length >= 2) {
      const m = multiplyMatrix(vp.transform, curM);
      let isFilled = false;
      let isStroked = false;
      let isClosed = false;
      let hasCurve = false;
      const segs: StrokeSegment[] = [];
      let cx = 0;
      let cy = 0;
      let sx = 0;
      let sy = 0;

      // pdfjs-dist v5+/v6 format: [drawOpNumber, [Float32Array], Float32Array(minMax)]
      if (typeof a[0] === 'number') {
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
        totalPathCount++;

        const dataBuf = a[1]?.[0] as Float32Array | number[] | undefined;
        const minMax = a[2] as Float32Array | number[] | undefined;
        if (!dataBuf || !dataBuf.length) continue;

        if (minMax && minMax.length === 4) {
          const p1 = applyPt(m, minMax[0], minMax[1]);
          const p2 = applyPt(m, minMax[2], minMax[3]);
          const bx1 = Math.min(p1[0], p2[0]);
          const bx2 = Math.max(p1[0], p2[0]);
          const by1 = Math.min(p1[1], p2[1]);
          const by2 = Math.max(p1[1], p2[1]);
          const maxB = Math.max(bx2 - bx1, by2 - by1);
          if (maxB > 22 || maxB < 0.35) continue;
          if (region && !rectsOverlap(bx1, by1, bx2, by2, region, 2)) continue;
        }

        isClosed = drawOp === OPS.closeStroke || drawOp === OPS.closeFillStroke;
        // DrawOPS: 0=moveTo, 1=lineTo, 2=curveTo, 3=quadraticCurveTo, 4=closePath
        for (let k = 0; k < dataBuf.length; ) {
          const cmd = dataBuf[k++];
          if (cmd === 0) {
            [cx, cy] = applyPt(m, dataBuf[k++], dataBuf[k++]);
            sx = cx;
            sy = cy;
          } else if (cmd === 1) {
            const [nx, ny] = applyPt(m, dataBuf[k++], dataBuf[k++]);
            segs.push([cx, cy, nx, ny]);
            cx = nx;
            cy = ny;
          } else if (cmd === 2) {
            const [x1, y1] = applyPt(m, dataBuf[k++], dataBuf[k++]);
            const [x2, y2] = applyPt(m, dataBuf[k++], dataBuf[k++]);
            const [x3, y3] = applyPt(m, dataBuf[k++], dataBuf[k++]);
            hasCurve = true;
            segs.push(...flattenCubic(cx, cy, x1, y1, x2, y2, x3, y3, 6));
            cx = x3;
            cy = y3;
          } else if (cmd === 3) {
            const [x1, y1] = applyPt(m, dataBuf[k++], dataBuf[k++]);
            const [x2, y2] = applyPt(m, dataBuf[k++], dataBuf[k++]);
            hasCurve = true;
            segs.push(...flattenQuad(cx, cy, x1, y1, x2, y2, 5));
            cx = x2;
            cy = y2;
          } else if (cmd === 4) {
            isClosed = true;
            if (Math.hypot(cx - sx, cy - sy) > 0.05) segs.push([cx, cy, sx, sy]);
            cx = sx;
            cy = sy;
          } else {
            break;
          }
        }
      } else if (Array.isArray(a[0]) && a[1]) {
        // Legacy pdfjs format: [subOps[], coords[]] followed by stroke/fill op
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
        totalPathCount++;

        const subOps = a[0] as number[];
        const coords = a[1] as number[] | Float32Array;
        let ci = 0;
        for (const sub of subOps) {
          if (sub === OPS.moveTo) {
            [cx, cy] = applyPt(m, coords[ci++], coords[ci++]);
            sx = cx;
            sy = cy;
          } else if (sub === OPS.lineTo) {
            const [nx, ny] = applyPt(m, coords[ci++], coords[ci++]);
            segs.push([cx, cy, nx, ny]);
            cx = nx;
            cy = ny;
          } else if (sub === OPS.curveTo) {
            const [x1, y1] = applyPt(m, coords[ci++], coords[ci++]);
            const [x2, y2] = applyPt(m, coords[ci++], coords[ci++]);
            const [x3, y3] = applyPt(m, coords[ci++], coords[ci++]);
            hasCurve = true;
            segs.push(...flattenCubic(cx, cy, x1, y1, x2, y2, x3, y3, 6));
            cx = x3;
            cy = y3;
          } else if (sub === OPS.curveTo2 || sub === OPS.curveTo3) {
            const [x1, y1] = applyPt(m, coords[ci++], coords[ci++]);
            const [x2, y2] = applyPt(m, coords[ci++], coords[ci++]);
            hasCurve = true;
            segs.push(...flattenQuad(cx, cy, x1, y1, x2, y2, 5));
            cx = x2;
            cy = y2;
          } else if (sub === OPS.closePath) {
            isClosed = true;
            if (Math.hypot(cx - sx, cy - sy) > 0.05) segs.push([cx, cy, sx, sy]);
            cx = sx;
            cy = sy;
          } else if (sub === OPS.rectangle) {
            const rx = coords[ci++];
            const ry = coords[ci++];
            const rw = coords[ci++];
            const rh = coords[ci++];
            const p0 = applyPt(m, rx, ry);
            const p1 = applyPt(m, rx + rw, ry);
            const p2 = applyPt(m, rx + rw, ry + rh);
            const p3 = applyPt(m, rx, ry + rh);
            segs.push([p0[0], p0[1], p1[0], p1[1]]);
            segs.push([p1[0], p1[1], p2[0], p2[1]]);
            segs.push([p2[0], p2[1], p3[0], p3[1]]);
            segs.push([p3[0], p3[1], p0[0], p0[1]]);
            isClosed = true;
          }
        }
      }

      if (!segs.length) continue;

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      let maxSegLen = 0;
      for (const [x1, y1, x2, y2] of segs) {
        if (x1 < minX) minX = x1;
        if (x2 < minX) minX = x2;
        if (y1 < minY) minY = y1;
        if (y2 < minY) minY = y2;
        if (x1 > maxX) maxX = x1;
        if (x2 > maxX) maxX = x2;
        if (y1 > maxY) maxY = y1;
        if (y2 > maxY) maxY = y2;
        const sl = Math.hypot(x2 - x1, y2 - y1);
        if (sl > maxSegLen) maxSegLen = sl;
      }

      const w = maxX - minX;
      const h = maxY - minY;
      const maxDim = Math.max(w, h);
      const minDim = Math.min(w, h);

      if (maxDim > 22 || maxDim < 0.35) continue;
      if (region && !rectsOverlap(minX, minY, maxX, maxY, region, 2)) continue;
      // Strip long single straight lines (extension/dimension/leader/border lines)
      if (segs.length === 1 && maxSegLen > 14.5) continue;
      // Strip elongated filled CAD dimension arrowheads (small 3-4 vertex skinny triangles)
      // while preserving equilateral filled '▼' CC key-characteristic triangles (minDim/maxDim >= 0.58)
      if (
        isFilled &&
        !hasCurve &&
        segs.length <= 4 &&
        minDim < 4.5 &&
        maxDim > 2.2 &&
        minDim / Math.max(0.1, maxDim) < 0.58
      ) {
        continue;
      }
      // Defer small closed bezier circles instead of blindly deleting them:
      // we KEEP circles crossed by a diagonal slash (that's a 'Ø' diameter glyph!) or inside a GD&T frame,
      // while still stripping unslashed mechanical bolt holes / dowel pins.
      if (hasCurve && !isFilled && w >= 1.6 && h >= 1.6 && minDim / maxDim >= 0.85) {
        if (isClosed || Math.hypot(cx - sx, cy - sy) < 0.8) {
          deferredClosedCircles.push({
            opIdx: i,
            segs,
            x: minX,
            y: minY,
            x2: maxX,
            y2: maxY,
            w,
            h,
            isFilled,
            hasCurve,
          });
          continue;
        }
      }

      candidateStrokes.push({
        opIdx: i,
        segs,
        x: minX,
        y: minY,
        x2: maxX,
        y2: maxY,
        w,
        h,
        isFilled,
        hasCurve,
      });
    }
  }

  // Rescue deferred closed circles that have a diagonal slash through them ('Ø' diameter symbol!)
  // or sit inside a GD&T tolerance compartment (e.g. 'Ø0.2' inside Compartment 1)
  for (const circle of deferredClosedCircles) {
    const cx = (circle.x + circle.x2) / 2;
    const cy = (circle.y + circle.y2) / 2;
    const hasSlash = candidateStrokes.some((s) => {
      if (s.segs.length > 3 || s.hasCurve) return false;
      if (s.x2 < circle.x - 1 || s.x > circle.x2 + 1 || s.y2 < circle.y - 1 || s.y > circle.y2 + 1) {
        return false;
      }
      return s.segs.some(([x1, y1, x2, y2]) => {
        const len = Math.hypot(x2 - x1, y2 - y1);
        if (len < Math.min(circle.w, circle.h) * 0.72) return false;
        const dx = x2 - x1;
        const dy = y2 - y1;
        const ang = (Math.atan2(Math.abs(dy), Math.abs(dx)) * 180) / Math.PI;
        if (ang < 20 || ang > 82) return false;
        const t = Math.max(0, Math.min(1, ((cx - x1) * dx + (cy - y1) * dy) / (len * len)));
        const d = Math.hypot(cx - (x1 + t * dx), cy - (y1 + t * dy));
        return d <= Math.max(circle.w, circle.h) * 0.28;
      });
    });
    if (hasSlash) {
      candidateStrokes.push(circle);
    }
  }

  // Strip strokes strictly inside Compartment 0 of any classified vector GD&T frame
  // (Compartment 0's symbol is already geometrically classified by extractVectorGdtFrames)
  const filteredStrokes = gdtFrames.length
    ? candidateStrokes.filter((s) => {
        const mx = (s.x + s.x2) / 2;
        const my = (s.y + s.y2) / 2;
        for (const f of gdtFrames) {
          if (!f.detectedSymbol && !f.hasSymbolStrokes) continue;
          const c0 = f.compartments[0];
          if (
            c0 &&
            mx >= c0.x - 0.5 &&
            mx <= c0.x + c0.width + 0.5 &&
            my >= c0.y - 0.5 &&
            my <= c0.y + c0.height + 0.5
          ) {
            return false;
          }
        }
        return true;
      })
    : candidateStrokes;

  const glyphs = buildVectorStrokeGlyphs(filteredStrokes);

  // Tag glyphs residing inside GD&T tolerance / datum compartments so word runs never cross dividers
  if (gdtFrames.length) {
    for (let fi = 0; fi < gdtFrames.length; fi++) {
      const frame = gdtFrames[fi];
      for (let ci = 1; ci < frame.compartments.length; ci++) {
        const comp = frame.compartments[ci];
        for (const g of glyphs) {
          const gx = (g.x + g.x2) / 2;
          const gy = (g.y + g.y2) / 2;
          if (
            gx >= comp.x - 0.6 &&
            gx <= comp.x + comp.width + 0.6 &&
            gy >= comp.y - 0.6 &&
            gy <= comp.y + comp.height + 0.6
          ) {
            g.gdtCompartmentKey = `f${fi}-c${ci}`;
          }
        }
      }
    }
  }

  const horizontalColons = findHorizontalColonMarkers(glyphs);
  const allRuns = buildVectorStrokeWordRuns(glyphs);
  const runs = filterLikelyTextRuns(allRuns);

  // Page qualifies as an outlined/SHX vector CAD page when it has substantial vector geometry,
  // multiple clustered text runs, and is not a raster scan image.
  const isOutlinedVectorPage =
    totalPathCount >= 60 &&
    (runs.length >= 3 || gdtFrames.length >= 1) &&
    (imageOpCount === 0 || totalPathCount >= 300);

  return {
    width: vp.width,
    height: vp.height,
    totalPathCount,
    imageOpCount,
    candidateStrokes: filteredStrokes,
    glyphs,
    runs,
    horizontalColons,
    gdtFrames,
    isOutlinedVectorPage,
  };
}

/**
 * Merges multi-stroke parts of the same character (e.g. '3' two arcs, '1' stem + base,
 * '±' 3 stacked bars, 'R' loop + leg, '+' crossing bars) into single glyph clusters
 * without merging separate side-by-side digits.
 */
export function buildVectorStrokeGlyphs(strokes: CandidateVectorStroke[]): VectorStrokeGlyph[] {
  const glyphs: VectorStrokeGlyph[] = strokes.map((s) => ({
    strokes: [s],
    x: s.x,
    y: s.y,
    x2: s.x2,
    y2: s.y2,
    w: s.w,
    h: s.h,
    hasCurve: s.hasCurve,
    segCount: s.segs.length,
  }));

  const cellSize = 12;
  const active = new Uint8Array(glyphs.length).fill(1);

  for (let pass = 0; pass < 3; pass++) {
    let mergedAny = false;
    const grid = new Map<string, number[]>();

    for (let i = 0; i < glyphs.length; i++) {
      if (!active[i]) continue;
      const g = glyphs[i];
      const cy0 = Math.floor((g.y - 3) / cellSize);
      const cy1 = Math.floor((g.y2 + 3) / cellSize);
      const cx0 = Math.floor((g.x - 3) / cellSize);
      const cx1 = Math.floor((g.x2 + 3) / cellSize);
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          const key = `${cx},${cy}`;
          let arr = grid.get(key);
          if (!arr) {
            arr = [];
            grid.set(key, arr);
          }
          arr.push(i);
        }
      }
    }

    for (let i = 0; i < glyphs.length; i++) {
      if (!active[i]) continue;
      const a = glyphs[i];
      const seen = new Set<number>();
      const cy0 = Math.floor((a.y - 3) / cellSize);
      const cy1 = Math.floor((a.y2 + 3) / cellSize);
      const cx0 = Math.floor((a.x - 3) / cellSize);
      const cx1 = Math.floor((a.x2 + 3) / cellSize);

      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
          const arr = grid.get(`${cx},${cy}`);
          if (!arr) continue;
          for (const j of arr) {
            if (j <= i || !active[j] || seen.has(j)) continue;
            seen.add(j);
            const b = glyphs[j];
            const u = unionBox(a, b);
            if (Math.max(u.w, u.h) > 16.5) continue;

            const gapX = Math.max(0, Math.max(a.x - b.x2, b.x - a.x2));
            const gapY = Math.max(0, Math.max(a.y - b.y2, b.y - a.y2));
            const ovX = overlap1D(a.x, a.x2, b.x, b.x2);
            const ovY = overlap1D(a.y, a.y2, b.y, b.y2);

            // Never merge two distinct full-sized characters standing side-by-side
            if (a.h >= 5.5 && b.h >= 5.5 && a.w >= 2.2 && b.w >= 2.2 && gapX > 0.25) continue;
            if (a.w >= 5.5 && b.w >= 5.5 && a.h >= 2.2 && b.h >= 2.2 && gapY > 0.25) continue;

            const touching = gapX <= 0.45 && gapY <= 0.45;
            const minW = Math.min(a.w, b.w);
            const minH = Math.min(a.h, b.h);
            const stackedHorizBar =
              minW >= 1.8 &&
              ovX >= minW * 0.6 &&
              gapY <= 2.5 &&
              (a.h <= 1.4 || b.h <= 1.4) &&
              u.h <= 12.5 &&
              u.w <= 8.5;
            const stackedVertBar =
              minH >= 1.8 &&
              ovY >= minH * 0.6 &&
              gapX <= 2.5 &&
              (a.w <= 1.4 || b.w <= 1.4) &&
              u.w <= 12.5 &&
              u.h <= 8.5;

            if (touching || stackedHorizBar || stackedVertBar) {
              a.strokes.push(...b.strokes);
              a.x = u.x;
              a.y = u.y;
              a.x2 = u.x2;
              a.y2 = u.y2;
              a.w = u.w;
              a.h = u.h;
              a.hasCurve = a.hasCurve || b.hasCurve;
              a.segCount += b.segCount;
              active[j] = 0;
              mergedAny = true;
            }
          }
        }
      }
    }

    if (!mergedAny) break;
  }

  const finalized = glyphs.filter((_, i) => active[i] === 1);
  // Geometrically tag 'Ø' diameter and '▽'/'▼' key-triangle glyphs so CRNN never corrupts missing dict symbols
  for (const g of finalized) {
    if (g.w >= 1.8 && g.h >= 1.8 && Math.max(g.w, g.h) <= 16.5) {
      const allSegs = g.strokes.flatMap((s) => s.segs);
      if (
        g.segCount >= 5 &&
        g.h >= 2.2 &&
        (isVectorGlyphDiameterSymbol(allSegs, 0) || isVectorGlyphDiameterSymbol(allSegs, 270))
      ) {
        g.knownSymbol = 'Ø';
      } else if (g.segCount >= 3 && g.segCount <= 10) {
        const isFilled = g.strokes.some((s) => s.isFilled);
        const triSym =
          classifyVectorGlyphKeyTriangle(allSegs, isFilled, 0) ??
          classifyVectorGlyphKeyTriangle(allSegs, isFilled, 270);
        if (triSym) {
          g.knownSymbol = triSym;
        }
      }
    }
  }
  return finalized;
}

/**
 * Finds pairs of tiny vertically aligned dots representing a horizontal ':' colon
 * (e.g. detail-view scale labels like "1 : 1.5" or "2 : 1").
 */
export function findHorizontalColonMarkers(glyphs: VectorStrokeGlyph[]): HorizontalColonMarker[] {
  const dots = glyphs.filter((g) => g.w <= 1.8 && g.h <= 2.2 && g.segCount <= 4);
  const colons: HorizontalColonMarker[] = [];
  const used = new Set<number>();

  for (let i = 0; i < dots.length; i++) {
    if (used.has(i)) continue;
    const a = dots[i];
    for (let j = i + 1; j < dots.length; j++) {
      if (used.has(j)) continue;
      const b = dots[j];
      const gapX = Math.max(0, Math.max(a.x - b.x2, b.x - a.x2));
      const gapY = Math.max(0, Math.max(a.y - b.y2, b.y - a.y2));
      const u = unionBox(a, b);
      if (gapX <= 0.8 && gapY >= 1.2 && gapY <= 4.8 && u.h >= 2.8 && u.h <= 7.5 && u.w <= 2.0) {
        used.add(i);
        used.add(j);
        colons.push({
          x: u.x,
          x2: u.x2,
          cy: (u.y + u.y2) / 2,
          h: u.h,
        });
        break;
      }
    }
  }
  return colons;
}

function isSmallPunct(g: VectorStrokeGlyph, H: number): boolean {
  return g.w <= H * 0.85 && g.h <= H * 0.85;
}

/**
 * Clusters glyphs into strictly Horizontal (0°) and strictly Vertical (270°) collinear word runs.
 * Grows bidirectionally from tallest core glyphs so leading '+', '-', '±' signs are always captured.
 */
export function buildVectorStrokeWordRuns(glyphs: VectorStrokeGlyph[]): VectorStrokeWordRun[] {
  const runs: VectorStrokeWordRun[] = [];
  const usedInH = new Set<number>();
  const usedInV = new Set<number>();

  // --- Pass 1: Horizontal (0°) runs ---
  const hCoreIdx: number[] = [];
  for (let i = 0; i < glyphs.length; i++) {
    const g = glyphs[i];
    if (g.h < 4.2 || g.h > 17.5 || g.w > 16) continue;
    if (g.w > g.h * 1.42 && g.w >= 5.5) continue; // clearly a vertical glyph
    if (g.w < 0.4 && g.segCount === 1) continue;
    hCoreIdx.push(i);
  }
  hCoreIdx.sort((ia, ib) => glyphs[ib].h - glyphs[ia].h || glyphs[ia].x - glyphs[ib].x);

  for (const seedIdx of hCoreIdx) {
    if (usedInH.has(seedIdx)) continue;
    const seed = glyphs[seedIdx];
    const group: number[] = [seedIdx];
    usedInH.add(seedIdx);
    let headX = seed.x;
    let tailX = seed.x2;
    const baseTop = seed.y;
    const baseBot = seed.y2;
    const baseH = seed.h;

    const canAbsorb = (g: VectorStrokeGlyph): boolean => {
      if (g.gdtCompartmentKey !== seed.gdtCompartmentKey) return false;
      const isFull = g.h >= baseH * 0.56 && g.h <= baseH * 1.38;
      if (isFull) {
        if (g.w > g.h * 1.42 && g.w >= 5.5) return false;
        const withinBand = g.y >= baseTop - baseH * 0.28 && g.y2 <= baseBot + baseH * 0.28;
        const capMatch =
          Math.abs(g.y - baseTop) <= baseH * 0.28 && Math.abs(g.y2 - baseBot) <= baseH * 0.28;
        return g.h >= baseH * 0.78 ? capMatch : withinBand && g.w <= baseH * 0.85;
      }
      if (isSmallPunct(g, baseH)) {
        return g.y >= baseTop - baseH * 0.16 && g.y2 <= baseBot + baseH * 0.16 && g.w <= baseH * 0.8;
      }
      return false;
    };

    // Grow right
    while (group.length < 28) {
      let bestIdx = -1;
      let bestGap = Infinity;
      for (let j = 0; j < glyphs.length; j++) {
        if (usedInH.has(j)) continue;
        const g = glyphs[j];
        const gap = g.x - tailX;
        if (gap < -baseH * 0.16 || gap > baseH * 0.65) continue;
        if (!canAbsorb(g)) continue;
        if (gap < bestGap) {
          bestGap = gap;
          bestIdx = j;
        }
      }
      if (bestIdx === -1) break;
      const g = glyphs[bestIdx];
      group.push(bestIdx);
      usedInH.add(bestIdx);
      tailX = Math.max(tailX, g.x2);
    }

    // Grow left (absorbs leading '+', '-', '±', etc.)
    while (group.length < 28) {
      let bestIdx = -1;
      let bestGap = Infinity;
      for (let j = 0; j < glyphs.length; j++) {
        if (usedInH.has(j)) continue;
        const g = glyphs[j];
        const gap = headX - g.x2;
        if (gap < -baseH * 0.16 || gap > baseH * 0.72) continue;
        if (!canAbsorb(g)) continue;
        if (gap < bestGap) {
          bestGap = gap;
          bestIdx = j;
        }
      }
      if (bestIdx === -1) break;
      const g = glyphs[bestIdx];
      group.unshift(bestIdx);
      usedInH.add(bestIdx);
      headX = Math.min(headX, g.x);
    }

    const fullCount = group.filter((idx) => glyphs[idx].h >= baseH * 0.55).length;
    if (fullCount >= 2) {
      const members = group.map((idx) => glyphs[idx]);
      const box = unionGlyphBounds(members);
      if (box.h <= baseH * 1.45) {
        runs.push({
          angleDeg: 0,
          fontHeight: baseH,
          members,
          bbox: { x: box.x, y: box.y, width: box.w, height: box.h },
        });
      } else {
        for (const idx of group) usedInH.delete(idx);
      }
    } else {
      for (const idx of group) usedInH.delete(idx);
    }
  }

  // --- Pass 2: Vertical (270°, bottom-to-top) runs ---
  const vCoreIdx: number[] = [];
  for (let i = 0; i < glyphs.length; i++) {
    if (usedInH.has(i)) continue;
    const g = glyphs[i];
    if (g.w < 4.2 || g.w > 17.5 || g.h > 16) continue;
    if (g.h > g.w * 1.42 && g.h >= 5.5) continue;
    if (g.h < 0.4 && g.segCount === 1) continue;
    vCoreIdx.push(i);
  }
  vCoreIdx.sort((ia, ib) => glyphs[ib].w - glyphs[ia].w || glyphs[ib].y2 - glyphs[ia].y2);

  for (const seedIdx of vCoreIdx) {
    if (usedInV.has(seedIdx) || usedInH.has(seedIdx)) continue;
    const seed = glyphs[seedIdx];
    const group: number[] = [seedIdx];
    usedInV.add(seedIdx);
    const baseLeft = seed.x;
    const baseRight = seed.x2;
    const baseH = seed.w;
    let headY = seed.y;
    let tailY = seed.y2;

    const canAbsorbV = (g: VectorStrokeGlyph): boolean => {
      if (g.gdtCompartmentKey !== seed.gdtCompartmentKey) return false;
      const isFull = g.w >= baseH * 0.56 && g.w <= baseH * 1.38;
      if (isFull) {
        if (g.h > g.w * 1.42 && g.h >= 5.5) return false;
        const withinBand = g.x >= baseLeft - baseH * 0.26 && g.x2 <= baseRight + baseH * 0.26;
        const capMatch =
          Math.abs(g.x - baseLeft) <= baseH * 0.26 && Math.abs(g.x2 - baseRight) <= baseH * 0.26;
        return g.w >= baseH * 0.78 ? capMatch : withinBand && g.h <= baseH * 0.85;
      }
      if (isSmallPunct(g, baseH)) {
        return g.x >= baseLeft - baseH * 0.16 && g.x2 <= baseRight + baseH * 0.16 && g.h <= baseH * 0.8;
      }
      return false;
    };

    // Grow upward (forward in 270° reading order)
    while (group.length < 28) {
      let bestIdx = -1;
      let bestGap = Infinity;
      for (let j = 0; j < glyphs.length; j++) {
        if (usedInV.has(j) || usedInH.has(j)) continue;
        const g = glyphs[j];
        const gap = headY - g.y2;
        if (gap < -baseH * 0.16 || gap > baseH * 0.65) continue;
        if (!canAbsorbV(g)) continue;
        if (gap < bestGap) {
          bestGap = gap;
          bestIdx = j;
        }
      }
      if (bestIdx === -1) break;
      const g = glyphs[bestIdx];
      group.push(bestIdx);
      usedInV.add(bestIdx);
      headY = Math.min(headY, g.y);
    }

    // Grow downward (leading signs)
    while (group.length < 28) {
      let bestIdx = -1;
      let bestGap = Infinity;
      for (let j = 0; j < glyphs.length; j++) {
        if (usedInV.has(j) || usedInH.has(j)) continue;
        const g = glyphs[j];
        const gap = g.y - tailY;
        if (gap < -baseH * 0.16 || gap > baseH * 0.72) continue;
        if (!canAbsorbV(g)) continue;
        if (gap < bestGap) {
          bestGap = gap;
          bestIdx = j;
        }
      }
      if (bestIdx === -1) break;
      const g = glyphs[bestIdx];
      group.unshift(bestIdx);
      usedInV.add(bestIdx);
      tailY = Math.max(tailY, g.y2);
    }

    const fullCount = group.filter((idx) => glyphs[idx].w >= baseH * 0.55).length;
    if (fullCount >= 2) {
      const members = group.map((idx) => glyphs[idx]);
      const box = unionGlyphBounds(members);
      if (box.w <= baseH * 1.45) {
        runs.push({
          angleDeg: 270,
          fontHeight: baseH,
          members,
          bbox: { x: box.x, y: box.y, width: box.w, height: box.h },
        });
      } else {
        for (const idx of group) usedInV.delete(idx);
      }
    } else {
      for (const idx of group) usedInV.delete(idx);
    }
  }

  // --- Pass 3: Standalone single-digit / datum glyphs (e.g. unilateral '0' tolerance or GD&T datum 'A') ---
  for (let i = 0; i < glyphs.length; i++) {
    if (usedInH.has(i) || usedInV.has(i)) continue;
    const g = glyphs[i];
    const inGdtCell = Boolean(g.gdtCompartmentKey);
    if (!inGdtCell && (g.hasCurve || g.segCount < 3)) continue;
    if (inGdtCell && g.segCount < 2) continue;
    const maxAspect = inGdtCell ? 1.15 : 0.72;
    if (g.h >= 4.5 && g.h <= 16 && g.w >= g.h * 0.22 && g.w <= g.h * maxAspect) {
      runs.push({
        angleDeg: 0,
        fontHeight: g.h,
        members: [g],
        bbox: { x: g.x, y: g.y, width: g.w, height: g.h },
        single: true,
      });
    } else if (g.w >= 4.5 && g.w <= 16 && g.h >= g.w * 0.22 && g.h <= g.w * maxAspect) {
      runs.push({
        angleDeg: 270,
        fontHeight: g.w,
        members: [g],
        bbox: { x: g.x, y: g.y, width: g.w, height: g.h },
        single: true,
      });
    }
  }

  return runs;
}

function filterLikelyTextRuns(runs: VectorStrokeWordRun[]): VectorStrokeWordRun[] {
  return runs.filter((r) => {
    const inGdtCell = r.members.some((m) => Boolean(m.gdtCompartmentKey));
    if (inGdtCell) return true;
    const hasKnownSym = r.members.some((m) => Boolean(m.knownSymbol));
    if (hasKnownSym) return true;
    if (r.single && r.members[0].hasCurve) return false;

    const curveRatio = r.members.filter((m) => m.hasCurve).length / r.members.length;
    if (curveRatio > 0.65 && r.members.length <= 3) {
      // Preserve real curved short dimensions like "R3", "R5", "Ø8", "0.2", "3.5"
      // (multi-segment/filled text glyphs) while still dropping simple 1-stroke part fillet arcs.
      const looksLikeSimplePartArcs = r.members.every(
        (m) =>
          m.hasCurve &&
          m.strokes.length === 1 &&
          !m.strokes[0].isFilled &&
          m.segCount <= 6,
      );
      if (looksLikeSimplePartArcs) return false;
    }
    return true;
  });
}

/**
 * Rasterizes ONLY the vector strokes of a single WordRun onto an upright, white-padded,
 * 48px-tall RGBA bitmap with crisp anti-aliased thickened capsule strokes so thin CAD SHX
 * lines and tiny decimal points are recognized cleanly by PP-OCRv4 CRNN.
 */
export function rasterizeWordRunUpright(run: VectorStrokeWordRun): {
  data: Uint8ClampedArray;
  width: number;
  height: number;
} {
  const recH = 48;
  const padY = 8;
  const padX = 14;
  const targetH = recH - padY * 2;

  const isVert = run.angleDeg === 270;
  const b = run.bbox;
  const rawW = isVert ? b.height : b.width;
  const rawH = isVert ? b.width : b.height;
  const scale = targetH / Math.max(1, rawH);

  const imgW = Math.max(32, Math.min(640, Math.ceil(rawW * scale) + padX * 2));
  const imgH = recH;
  const data = new Uint8ClampedArray(imgW * imgH * 4);
  data.fill(255);

  const strokeRadius = Math.max(1.2, Math.min(1.75, targetH * 0.044));

  const mapPt = (px: number, py: number): [number, number] =>
    isVert
      ? [(b.y + b.height - py) * scale + padX, (px - b.x) * scale + padY]
      : [(px - b.x) * scale + padX, (py - b.y) * scale + padY];

  const drawSeg = (x1: number, y1: number, x2: number, y2: number, rad: number) => {
    const minX = Math.max(0, Math.floor(Math.min(x1, x2) - rad - 1));
    const maxX = Math.min(imgW - 1, Math.ceil(Math.max(x1, x2) + rad + 1));
    const minY = Math.max(0, Math.floor(Math.min(y1, y2) - rad - 1));
    const maxY = Math.min(imgH - 1, Math.ceil(Math.max(y1, y2) + rad + 1));
    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const t =
          lenSq > 1e-6 ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / lenSq)) : 0;
        const dist = Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy));
        if (dist <= rad + 0.85) {
          const alpha =
            dist <= rad - 0.35 ? 1 : Math.max(0, Math.min(1, (rad + 0.85 - dist) / 1.2));
          const gray = Math.round(255 * (1 - alpha));
          const idx = (y * imgW + x) * 4;
          if (gray < data[idx]) {
            data[idx] = gray;
            data[idx + 1] = gray;
            data[idx + 2] = gray;
          }
        }
      }
    }
  };

  for (const g of run.members) {
    for (const s of g.strokes) {
      // Slightly emphasize tiny decimal dots so CRNN never drops '.'
      const isTinyDot = Math.max(s.w, s.h) <= run.fontHeight * 0.24 && s.segs.length <= 2;
      const r = isTinyDot ? strokeRadius * 1.35 : strokeRadius;
      for (const [x1, y1, x2, y2] of s.segs) {
        const [ux1, uy1] = mapPt(x1, y1);
        const [ux2, uy2] = mapPt(x2, y2);
        drawSeg(ux1, uy1, ux2, uy2, r);
      }
    }
  }

  return { data, width: imgW, height: imgH };
}

/**
 * Post-processes raw CRNN line output for a clustered vector word run:
 * - Drops wide/flat mechanical rib hallucinations (multi-glyph 20x5pt rib read as a single digit)
 * - Normalizes isolated narrow oval '0' read as 'o'/'O' (needed for unilateral '+0.15 / 0' tolerances)
 */
export function postProcessVectorStrokeRec(
  run: VectorStrokeWordRun,
  rec: { text: string; confidence: number },
): OcrTextBox | null {
  let text = rec.text.trim();
  if (!text) return null;

  const major = Math.max(run.bbox.width, run.bbox.height);
  const minor = Math.min(run.bbox.width, run.bbox.height);

  if (run.single) {
    const inGdtCell = Boolean(run.members[0]?.gdtCompartmentKey);
    if (inGdtCell && /^[A-Z]$/i.test(text) && rec.confidence >= 0.45) {
      return {
        text: text.toUpperCase(),
        bbox: { ...run.bbox },
        confidence: rec.confidence,
        angleDeg: run.angleDeg,
      };
    }
    if (/^[oO0]$/.test(text) && rec.confidence >= 0.45) {
      text = '0';
      return {
        text,
        bbox: { ...run.bbox },
        confidence: rec.confidence,
        angleDeg: run.angleDeg,
      };
    }
    if (
      rec.confidence >= (inGdtCell ? 0.6 : 0.85) &&
      /^[1-9]$/.test(text) &&
      minor >= 2.6 &&
      major <= 12.5
    ) {
      return {
        text,
        bbox: { ...run.bbox },
        confidence: rec.confidence,
        angleDeg: run.angleDeg,
      };
    }
    return null;
  }

  // Reject mechanical-geometry runs (e.g. a 7-glyph part-rib cluster hallucinated as "01" or "7"):
  // a genuine multi-glyph text run cannot yield a single char or far fewer chars than its full-height glyphs.
  const fullGlyphCount = run.members.filter((m) =>
    run.angleDeg === 270 ? m.w >= run.fontHeight * 0.55 : m.h >= run.fontHeight * 0.55,
  ).length;
  if (text.length === 1) {
    if (major / Math.max(1, minor) >= 1.8 || fullGlyphCount >= 2 || run.fontHeight > 14.5) {
      return null;
    }
  }
  if (fullGlyphCount >= 4 && text.length < Math.ceil(fullGlyphCount * 0.45)) {
    return null;
  }

  if (rec.confidence < 0.55) return null;
  return {
    text,
    bbox: { ...run.bbox },
    confidence: rec.confidence,
    angleDeg: run.angleDeg,
  };
}

/**
 * Recombines horizontal CAD detail-view scale ratio tokens split by a wide colon
 * (e.g. "1" + ":" + "1.5" -> "1:1.5") so tolerance-rules cleanly discards them as scale ratios
 * without touching vertical dimensions or standalone numbers.
 */
export function mergeHorizontalScaleRatioBoxes(
  boxes: OcrTextBox[],
  colons: HorizontalColonMarker[],
): OcrTextBox[] {
  if (!colons.length || !boxes.length) return boxes;

  const consumed = new Set<number>();
  const merged: OcrTextBox[] = [];

  for (const colon of colons) {
    // Find the nearest horizontal numeric box on the left and right of this colon
    let leftIdx = -1;
    let leftGap = Infinity;
    let rightIdx = -1;
    let rightGap = Infinity;

    for (let i = 0; i < boxes.length; i++) {
      if (consumed.has(i)) continue;
      const b = boxes[i];
      if ((b.angleDeg ?? 0) !== 0) continue;
      const t = b.text.trim();
      if (!/^\d+(?:\.\d+)?$/.test(t)) continue;
      const bCy = b.bbox.y + b.bbox.height / 2;
      if (Math.abs(bCy - colon.cy) > Math.max(4, b.bbox.height * 0.45)) continue;

      const maxSpan = Math.max(12, b.bbox.height * 1.45);
      const gLeft = colon.x - (b.bbox.x + b.bbox.width);
      if (gLeft >= -1 && gLeft <= maxSpan && gLeft < leftGap) {
        leftGap = gLeft;
        leftIdx = i;
      }
      const gRight = b.bbox.x - colon.x2;
      if (gRight >= -1 && gRight <= maxSpan && gRight < rightGap) {
        rightGap = gRight;
        rightIdx = i;
      }
    }

    if (leftIdx !== -1 && rightIdx !== -1 && leftIdx !== rightIdx) {
      consumed.add(leftIdx);
      consumed.add(rightIdx);
      const lb = boxes[leftIdx];
      const rb = boxes[rightIdx];
      const x1 = Math.min(lb.bbox.x, rb.bbox.x);
      const y1 = Math.min(lb.bbox.y, rb.bbox.y);
      const x2 = Math.max(lb.bbox.x + lb.bbox.width, rb.bbox.x + rb.bbox.width);
      const y2 = Math.max(lb.bbox.y + lb.bbox.height, rb.bbox.y + rb.bbox.height);
      merged.push({
        text: `${lb.text.trim()}:${rb.text.trim()}`,
        bbox: { x: x1, y: y1, width: x2 - x1, height: y2 - y1 },
        confidence: Math.min(lb.confidence, rb.confidence),
        angleDeg: 0,
      });
    } else if (rightIdx !== -1) {
      // Even when left '1' was too thin to emit as a standalone glyph (e.g. "1 : 1.5" where '1' is 1.1pt wide),
      // check if a narrow vertical glyph sits on the left side of the colon — if not, check boxes only:
      // we handle thin '1' via mergeHorizontalScaleRatioWithGlyphs below.
    }
  }

  for (let i = 0; i < boxes.length; i++) {
    if (!consumed.has(i)) merged.push(boxes[i]);
  }
  return merged;
}

/**
 * Extended scale-ratio merger that also recognizes when the left side of a horizontal "1 : 1.5"
 * is a narrow single-stroke '1' glyph (too narrow to emit as a standalone OCR box).
 */
export function mergeHorizontalScaleRatioWithGlyphs(
  boxes: OcrTextBox[],
  colons: HorizontalColonMarker[],
  glyphs: VectorStrokeGlyph[],
): OcrTextBox[] {
  const firstPass = mergeHorizontalScaleRatioBoxes(boxes, colons);
  if (!colons.length) return firstPass;

  const consumed = new Set<number>();
  const out: OcrTextBox[] = [];

  for (let i = 0; i < firstPass.length; i++) {
    const b = firstPass[i];
    if ((b.angleDeg ?? 0) === 0 && /^\d+(?:\.\d+)?$/.test(b.text.trim())) {
      const bCy = b.bbox.y + b.bbox.height / 2;
      const bH = b.bbox.height;
      const matchingColon = colons.find(
        (c) =>
          Math.abs(c.cy - bCy) <= Math.max(4, bH * 0.45) &&
          b.bbox.x - c.x2 >= 0.5 &&
          b.bbox.x - c.x2 <= Math.max(12, bH * 1.45),
      );
      if (matchingColon) {
        const hasLeftDigitGlyph = glyphs.some(
          (g) =>
            g.h >= bH * 0.7 &&
            g.h <= bH * 1.3 &&
            g.w <= bH * 0.75 &&
            Math.abs((g.y + g.h / 2) - matchingColon.cy) <= bH * 0.4 &&
            matchingColon.x - g.x2 >= 0.5 &&
            matchingColon.x - g.x2 <= Math.max(12, bH * 1.45),
        );
        if (hasLeftDigitGlyph) {
          consumed.add(i);
          out.push({
            ...b,
            text: `1:${b.text.trim()}`,
          });
          continue;
        }
      }
    }
    if (!consumed.has(i)) out.push(b);
  }
  return out;
}
