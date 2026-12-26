import type { Rect } from '../types';
import {
  classifyGdtSymbolFromBinaryBitmap,
  classifyRasterGlyphKeyTriangle,
  isRasterGlyphDiameterSymbol,
  type GdtSymbolChar,
} from './gdt-symbols';

export interface SimpleRgbaImage {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

export interface RasterGdtFrame {
  /** Frame bounding box in image pixel coordinates */
  bbox: Rect;
  /** 0 = horizontal L->R, 270 = vertical B->T */
  orientation: 0 | 270;
  /** Compartments in reading order [symbolBox, valueBox, datum1?, ...] (inset cleanly inside borders) */
  compartments: Rect[];
  /** Classified canonical GD&T special symbol from Compartment 0 */
  detectedSymbol: GdtSymbolChar;
  symbolConfidence: number;
}

interface HRun {
  y: number;
  x1: number;
  x2: number;
  thickness: number;
}

interface VRun {
  x: number;
  y1: number;
  y2: number;
  thickness: number;
}

function buildBinaryInkMask(img: SimpleRgbaImage, lumThreshold = 178): Uint8Array {
  const { data, width, height } = img;
  const mask = new Uint8Array(width * height);
  for (let i = 0, p = 0; p < mask.length; i += 4, p++) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    if (lum < lumThreshold) mask[p] = 1;
  }
  return mask;
}

function extractMergedHRuns(mask: Uint8Array, w: number, h: number, minLen: number): HRun[] {
  const raw: Array<{ y: number; x1: number; x2: number }> = [];
  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    let x = 0;
    while (x < w) {
      if (!mask[rowOff + x]) {
        x++;
        continue;
      }
      const start = x;
      let gaps = 0;
      let lastDark = x;
      x++;
      while (x < w) {
        if (mask[rowOff + x]) {
          lastDark = x;
          gaps = 0;
        } else {
          gaps++;
          if (gaps > 1) break;
        }
        x++;
      }
      if (lastDark - start + 1 >= minLen) {
        raw.push({ y, x1: start, x2: lastDark });
      }
    }
  }

  // Merge vertically adjacent rows belonging to the same border stroke (thickness 1..5px)
  const merged: HRun[] = [];
  const used = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    let yMin = raw[i].y;
    let yMax = raw[i].y;
    let x1 = raw[i].x1;
    let x2 = raw[i].x2;

    for (let j = i + 1; j < raw.length; j++) {
      if (used[j]) continue;
      if (raw[j].y > yMax + 2) break;
      const ov = Math.min(x2, raw[j].x2) - Math.max(x1, raw[j].x1);
      const minSpan = Math.min(x2 - x1, raw[j].x2 - raw[j].x1);
      if (ov >= minSpan * 0.72 && Math.abs(raw[j].x1 - x1) <= 6 && Math.abs(raw[j].x2 - x2) <= 6) {
        used[j] = 1;
        if (raw[j].y > yMax) yMax = raw[j].y;
        if (raw[j].x1 < x1) x1 = raw[j].x1;
        if (raw[j].x2 > x2) x2 = raw[j].x2;
      }
    }
    const thickness = yMax - yMin + 1;
    if (thickness <= 6) {
      merged.push({ y: (yMin + yMax) / 2, x1, x2, thickness });
    }
  }

  return merged;
}

function extractMergedVRuns(mask: Uint8Array, w: number, h: number, minLen: number): VRun[] {
  const raw: Array<{ x: number; y1: number; y2: number }> = [];
  for (let x = 0; x < w; x++) {
    let y = 0;
    while (y < h) {
      if (!mask[y * w + x]) {
        y++;
        continue;
      }
      const start = y;
      let gaps = 0;
      let lastDark = y;
      y++;
      while (y < h) {
        if (mask[y * w + x]) {
          lastDark = y;
          gaps = 0;
        } else {
          gaps++;
          if (gaps > 1) break;
        }
        y++;
      }
      if (lastDark - start + 1 >= minLen) {
        raw.push({ x, y1: start, y2: lastDark });
      }
    }
  }

  const merged: VRun[] = [];
  const used = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    let xMin = raw[i].x;
    let xMax = raw[i].x;
    let y1 = raw[i].y1;
    let y2 = raw[i].y2;

    for (let j = i + 1; j < raw.length; j++) {
      if (used[j]) continue;
      if (raw[j].x > xMax + 2) break;
      const ov = Math.min(y2, raw[j].y2) - Math.max(y1, raw[j].y1);
      const minSpan = Math.min(y2 - y1, raw[j].y2 - raw[j].y1);
      if (ov >= minSpan * 0.72 && Math.abs(raw[j].y1 - y1) <= 6 && Math.abs(raw[j].y2 - y2) <= 6) {
        used[j] = 1;
        if (raw[j].x > xMax) xMax = raw[j].x;
        if (raw[j].y1 < y1) y1 = raw[j].y1;
        if (raw[j].y2 > y2) y2 = raw[j].y2;
      }
    }
    const thickness = xMax - xMin + 1;
    if (thickness <= 6) {
      merged.push({ x: (xMin + xMax) / 2, y1, y2, thickness });
    }
  }

  return merged;
}

function cropBinarySubMask(
  mask: Uint8Array,
  imgW: number,
  imgH: number,
  rect: Rect,
): { bitmap: Uint8Array; width: number; height: number; inkCount: number } {
  const x0 = Math.max(0, Math.floor(rect.x));
  const y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(imgW, Math.ceil(rect.x + rect.width));
  const y1 = Math.min(imgH, Math.ceil(rect.y + rect.height));
  const cw = Math.max(0, x1 - x0);
  const ch = Math.max(0, y1 - y0);
  const bitmap = new Uint8Array(cw * ch);
  let inkCount = 0;
  for (let y = 0; y < ch; y++) {
    const srcOff = (y0 + y) * imgW + x0;
    const dstOff = y * cw;
    for (let x = 0; x < cw; x++) {
      const v = mask[srcOff + x];
      bitmap[dstOff + x] = v;
      inkCount += v;
    }
  }
  return { bitmap, width: cw, height: ch, inkCount };
}

function rotateBinary90CW(
  bitmap: Uint8Array,
  width: number,
  height: number,
): { bitmap: Uint8Array; width: number; height: number } {
  const nw = height;
  const nh = width;
  const out = new Uint8Array(nw * nh);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      out[x * nw + (height - 1 - y)] = bitmap[y * width + x];
    }
  }
  return { bitmap: out, width: nw, height: nh };
}

function clusterCoords(values: number[], tol = 4): number[] {
  if (!values.length) return [];
  const sorted = [...values].sort((a, b) => a - b);
  const out: number[] = [];
  let sum = sorted[0];
  let cnt = 1;
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] - sum / cnt <= tol) {
      sum += sorted[i];
      cnt++;
    } else {
      out.push(sum / cnt);
      sum = sorted[i];
      cnt = 1;
    }
  }
  out.push(sum / cnt);
  return out;
}

/**
 * Detects multi-compartment GD&T feature control frames directly in a cleaned RGBA raster image
 * (scanned PDFs / Region OCR crops) and classifies Compartment 0 among the 14 canonical special symbols.
 */
export function detectRasterGdtFrames(image: SimpleRgbaImage): RasterGdtFrame[] {
  const { width: w, height: h } = image;
  if (w < 24 || h < 14) return [];

  const mask = buildBinaryInkMask(image);
  const hRuns = extractMergedHRuns(mask, w, h, 18);
  const vRuns = extractMergedVRuns(mask, w, h, 12);
  const frames: RasterGdtFrame[] = [];

  // --- Horizontal frames (0°) ---
  for (let i = 0; i < hRuns.length; i++) {
    const top = hRuns[i];
    for (let j = i + 1; j < hRuns.length; j++) {
      const bot = hRuns[j];
      const H = bot.y - top.y;
      if (H < 12) continue;
      if (H > 140) break;

      const ox1 = Math.max(top.x1, bot.x1);
      const ox2 = Math.min(top.x2, bot.x2);
      const ow = ox2 - ox1;
      if (ow < H * 1.35 || ow > H * 16) continue;

      const vXs: number[] = [];
      let maxThick = Math.max(top.thickness, bot.thickness);
      const endTol = Math.max(2, Math.ceil(maxThick) + 1);
      for (const v of vRuns) {
        if (v.x < ox1 - 4 || v.x > ox2 + 4) continue;
        const cov = Math.min(v.y2, bot.y) - Math.max(v.y1, top.y);
        // Require divider bars to touch top & bottom borders so interior ⌖/⊥/∥ strokes aren't mistaken for dividers
        if (cov >= H * 0.86 && v.y1 <= top.y + endTol && v.y2 >= bot.y - endTol) {
          vXs.push(v.x);
          if (v.thickness > maxThick) maxThick = v.thickness;
        }
      }
      const xs = clusterCoords(vXs, Math.max(3, maxThick + 2));
      if (xs.length < 3) continue;

      const firstW = xs[1] - xs[0];
      const secondW = xs[2] - xs[1];
      if (firstW < H * 0.55 || firstW > H * 2.15) continue;
      if (secondW < H * 0.55) continue;

      const inset = Math.max(2, Math.ceil(maxThick * 0.65) + 1);
      const comp0Inner: Rect = {
        x: xs[0] + inset,
        y: top.y + inset,
        width: Math.max(1, firstW - inset * 2),
        height: Math.max(1, H - inset * 2),
      };
      const comp1Inner: Rect = {
        x: xs[1] + inset,
        y: top.y + inset,
        width: Math.max(1, secondW - inset * 2),
        height: Math.max(1, H - inset * 2),
      };

      const sub0 = cropBinarySubMask(mask, w, h, comp0Inner);
      const sub1 = cropBinarySubMask(mask, w, h, comp1Inner);
      const area0 = Math.max(1, sub0.width * sub0.height);
      const area1 = Math.max(1, sub1.width * sub1.height);
      if (sub0.inkCount < 6 || sub0.inkCount / area0 > 0.58) continue;
      if (sub1.inkCount < 6 || sub1.inkCount / area1 > 0.65) continue;

      const cls = classifyGdtSymbolFromBinaryBitmap(sub0.bitmap, sub0.width, sub0.height);
      if (!cls || cls.confidence < 0.42) continue;

      const compartments: Rect[] = [];
      for (let k = 0; k < xs.length - 1; k++) {
        compartments.push({
          x: xs[k] + inset,
          y: top.y + inset,
          width: Math.max(1, xs[k + 1] - xs[k] - inset * 2),
          height: Math.max(1, H - inset * 2),
        });
      }

      frames.push({
        bbox: {
          x: Math.max(0, xs[0] - 1),
          y: Math.max(0, top.y - 1),
          width: Math.min(w, xs[xs.length - 1] - xs[0] + 2),
          height: Math.min(h, H + 2),
        },
        orientation: 0,
        compartments,
        detectedSymbol: cls.symbol,
        symbolConfidence: cls.confidence,
      });
    }
  }

  // --- Vertical frames (270°, bottom-to-top) ---
  for (let i = 0; i < vRuns.length; i++) {
    const left = vRuns[i];
    for (let j = i + 1; j < vRuns.length; j++) {
      const right = vRuns[j];
      const W = right.x - left.x;
      if (W < 12) continue;
      if (W > 140) break;

      const oy1 = Math.max(left.y1, right.y1);
      const oy2 = Math.min(left.y2, right.y2);
      const oh = oy2 - oy1;
      if (oh < W * 1.35 || oh > W * 16) continue;

      const hYs: number[] = [];
      let maxThick = Math.max(left.thickness, right.thickness);
      const endTol = Math.max(2, Math.ceil(maxThick) + 1);
      for (const hr of hRuns) {
        if (hr.y < oy1 - 4 || hr.y > oy2 + 4) continue;
        const cov = Math.min(hr.x2, right.x) - Math.max(hr.x1, left.x);
        if (cov >= W * 0.86 && hr.x1 <= left.x + endTol && hr.x2 >= right.x - endTol) {
          hYs.push(hr.y);
          if (hr.thickness > maxThick) maxThick = hr.thickness;
        }
      }
      const ysAsc = clusterCoords(hYs, Math.max(3, maxThick + 2));
      if (ysAsc.length < 3) continue;

      const ysDesc = [...ysAsc].reverse();
      const firstH = ysDesc[0] - ysDesc[1];
      const secondH = ysDesc[1] - ysDesc[2];
      if (firstH < W * 0.55 || firstH > W * 2.15) continue;
      if (secondH < W * 0.55) continue;

      const inset = Math.max(2, Math.ceil(maxThick * 0.65) + 1);
      const comp0Inner: Rect = {
        x: left.x + inset,
        y: ysDesc[1] + inset,
        width: Math.max(1, W - inset * 2),
        height: Math.max(1, firstH - inset * 2),
      };
      const comp1Inner: Rect = {
        x: left.x + inset,
        y: ysDesc[2] + inset,
        width: Math.max(1, W - inset * 2),
        height: Math.max(1, secondH - inset * 2),
      };

      const sub0Raw = cropBinarySubMask(mask, w, h, comp0Inner);
      const sub1 = cropBinarySubMask(mask, w, h, comp1Inner);
      if (sub0Raw.inkCount < 6 || sub1.inkCount < 6) continue;
      const rot0 = rotateBinary90CW(sub0Raw.bitmap, sub0Raw.width, sub0Raw.height);
      const cls = classifyGdtSymbolFromBinaryBitmap(rot0.bitmap, rot0.width, rot0.height);
      if (!cls || cls.confidence < 0.42) continue;

      const compartments: Rect[] = [];
      for (let k = 0; k < ysDesc.length - 1; k++) {
        compartments.push({
          x: left.x + inset,
          y: ysDesc[k + 1] + inset,
          width: Math.max(1, W - inset * 2),
          height: Math.max(1, ysDesc[k] - ysDesc[k + 1] - inset * 2),
        });
      }

      frames.push({
        bbox: {
          x: Math.max(0, left.x - 1),
          y: Math.max(0, ysAsc[0] - 1),
          width: Math.min(w, W + 2),
          height: Math.min(h, ysAsc[ysAsc.length - 1] - ysAsc[0] + 2),
        },
        orientation: 270,
        compartments,
        detectedSymbol: cls.symbol,
        symbolConfidence: cls.confidence,
      });
    }
  }

  // Deduplicate overlapping raster frames (and prevent perpendicular slices across stacked 2-row frames)
  frames.sort((a, b) => b.compartments.length - a.compartments.length || b.symbolConfidence - a.symbolConfidence);
  const kept: RasterGdtFrame[] = [];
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
      if (k.orientation !== f.orientation) perpCoveredArea += inter;
      const minArea = Math.max(1, Math.min(fArea, k.bbox.width * k.bbox.height));
      return inter / minArea > 0.65;
    });
    if (!dup && perpCoveredArea / fArea <= 0.8) kept.push(f);
  }
  return kept;
}

/**
 * Inspects the leading glyph inside a horizontal upright RGBA text-line crop to verify
 * whether PP-OCRv4's leading '0'/'O'/'Q'/'8' misread is visually a diameter 'Ø' symbol.
 */
export function hasLeadingDiameterGlyphInRgba(crop: SimpleRgbaImage): boolean {
  const { width: w, height: h } = crop;
  if (w < 10 || h < 8) return false;
  const mask = buildBinaryInkMask(crop);

  // Compute column ink projection to isolate the first character horizontally
  let firstCol = -1;
  let endCol = -1;
  let emptyRun = 0;
  for (let x = 0; x < w; x++) {
    let colInk = 0;
    for (let y = 0; y < h; y++) {
      if (mask[y * w + x]) colInk++;
    }
    if (colInk > 0) {
      if (firstCol < 0) firstCol = x;
      endCol = x;
      emptyRun = 0;
    } else if (firstCol >= 0) {
      emptyRun++;
      if (emptyRun >= 2 && endCol - firstCol + 1 >= Math.max(4, h * 0.28)) {
        break;
      }
    }
  }
  if (firstCol < 0 || endCol <= firstCol) return false;

  // Cap first glyph width to <= 1.25 * height in case glyphs touch slightly
  const maxGlyphEnd = Math.min(endCol, firstCol + Math.ceil(h * 1.2));
  const sub = cropBinarySubMask(mask, w, h, {
    x: firstCol,
    y: 0,
    width: maxGlyphEnd - firstCol + 1,
    height: h,
  });
  return isRasterGlyphDiameterSymbol(sub.bitmap, sub.width, sub.height);
}

/**
 * Inspects the leading glyph inside a horizontal upright RGBA text-line crop to detect
 * a key-characteristic downward triangle ('▽' hollow SC or '▼' solid filled CC).
 * Rescues PP-OCRv4's missing '▽' dictionary entry (which otherwise outputs 'V'/'v'/'Y'/'▼' or drops it).
 */
export function detectLeadingKeyTriangleInRgba(crop: SimpleRgbaImage): '▽' | '▼' | null {
  const { width: w, height: h } = crop;
  if (w < 10 || h < 8) return null;
  const mask = buildBinaryInkMask(crop);

  let firstCol = -1;
  let endCol = -1;
  let emptyRun = 0;
  for (let x = 0; x < w; x++) {
    let colInk = 0;
    for (let y = 0; y < h; y++) {
      if (mask[y * w + x]) colInk++;
    }
    if (colInk > 0) {
      if (firstCol < 0) firstCol = x;
      endCol = x;
      emptyRun = 0;
    } else if (firstCol >= 0) {
      emptyRun++;
      if (emptyRun >= 2 && endCol - firstCol + 1 >= Math.max(5, h * 0.32)) {
        break;
      }
    }
  }
  if (firstCol < 0 || endCol <= firstCol) return null;

  const maxGlyphEnd = Math.min(endCol, firstCol + Math.ceil(h * 1.35));
  const sub = cropBinarySubMask(mask, w, h, {
    x: firstCol,
    y: 0,
    width: maxGlyphEnd - firstCol + 1,
    height: h,
  });
  return classifyRasterGlyphKeyTriangle(sub.bitmap, sub.width, sub.height);
}
