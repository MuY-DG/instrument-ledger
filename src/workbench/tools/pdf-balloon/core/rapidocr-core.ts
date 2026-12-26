import type * as OrtNamespace from 'onnxruntime-web';
import type { Rect } from '../types';
import type { OcrTextBox } from './ocr-provider';
import {
  detectLeadingKeyTriangleInRgba,
  detectRasterGdtFrames,
  hasLeadingDiameterGlyphInRgba,
} from './gdt-raster';

export interface RgbaImage {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

export interface RapidOcrSessions {
  ort: typeof OrtNamespace;
  detSession: OrtNamespace.InferenceSession;
  recSession: OrtNamespace.InferenceSession;
  dict: string[];
}

const DET_MEAN = [0.485, 0.456, 0.406];
const DET_STD = [0.229, 0.224, 0.225];

/**
 * Strips bright high-luminance CAD construction/dimension lines (such as AutoCAD pure cyan #00FFFF
 * or pale yellow lines) to crisp white while preserving 100% of black, gray, dark-blue, and red text.
 * Eliminates phantom OCR hallucinations (like "二" / "一" on empty dimension lines) and improves
 * digit accuracy when cyan arrows pass directly beneath numbers.
 */
export function stripLightCadLines(src: RgbaImage): RgbaImage {
  const sd = src.data;
  const out = new Uint8Array(sd.length);
  for (let i = 0; i < sd.length; i += 4) {
    const r = sd[i];
    const g = sd[i + 1];
    const b = sd[i + 2];
    const a = sd[i + 3];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const isCyanLine = g > 165 && b > 165 && r < 145 && g - r > 45 && b - r > 45;
    const isYellowLine = r > 195 && g > 195 && b < 130 && lum > 180;
    const isPaleGreenLine = g > 200 && r < 155 && b < 155 && lum > 170;
    if (isCyanLine || isYellowLine || isPaleGreenLine) {
      out[i] = 255;
      out[i + 1] = 255;
      out[i + 2] = 255;
      out[i + 3] = 255;
    } else {
      out[i] = r;
      out[i + 1] = g;
      out[i + 2] = b;
      out[i + 3] = a;
    }
  }
  return { data: out, width: src.width, height: src.height };
}

/**
 * Checks whether a cleaned crop actually contains genuine text-like dark ink strokes
 * (as opposed to pure whitespace or a single thin straight border line).
 */
export function hasMeaningfulDarkInk(src: RgbaImage): boolean {
  const { data: sd, width: w, height: h } = src;
  if (w < 4 || h < 4) return false;
  let darkCount = 0;
  let transitions = 0;
  let minX = w;
  let maxX = -1;
  let minY = h;
  let maxY = -1;

  for (let y = 0; y < h; y++) {
    let prevDark = false;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const lum = 0.299 * sd[i] + 0.587 * sd[i + 1] + 0.114 * sd[i + 2];
      const isDark = lum < 175;
      if (isDark) {
        darkCount++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      if (isDark !== prevDark) {
        transitions++;
        prevDark = isDark;
      }
    }
  }

  if (darkCount < 14) return false;
  const spanW = maxX - minX + 1;
  const spanH = maxY - minY + 1;
  if (spanW < 3 || spanH < 4) return false;

  // Reject a single solid straight horizontal or vertical line (e.g. a cropped frame border)
  const bboxArea = spanW * spanH;
  const fillRatio = darkCount / Math.max(1, bboxArea);
  if ((spanH <= 3 || spanW <= 3) && fillRatio > 0.72) return false;
  if (transitions < 8) return false;

  return true;
}

/**
 * Computes the tight bounding box around dark ink pixels (lum < 175) inside an RGBA crop.
 * Allows direct single-line CRNN fallback to work accurately even when the user dragged a loose
 * marquee rectangle with generous whitespace padding around the target text.
 */
export function findDarkInkBounds(src: RgbaImage): Rect | null {
  const { data: sd, width: w, height: h } = src;
  let minX = w;
  let maxX = -1;
  let minY = h;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const lum = 0.299 * sd[i] + 0.587 * sd[i + 1] + 0.114 * sd[i + 2];
      if (lum < 175) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return {
    x: minX,
    y: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  };
}

export function parsePpOcrDictionary(text: string): string[] {
  // Index 0 = CTC blank, 1..N = dictionary characters, N+1 = space
  const lines = text.replace(/\r/g, '').split('\n');
  while (lines.length && lines[lines.length - 1] === '') lines.pop();
  return ['', ...lines, ' '];
}

function resizeRgbaBilinear(src: RgbaImage, dstW: number, dstH: number): Uint8Array {
  const out = new Uint8Array(dstW * dstH * 4);
  const sw = src.width;
  const sh = src.height;
  const sd = src.data;
  const scaleX = sw / dstW;
  const scaleY = sh / dstH;

  for (let y = 0; y < dstH; y++) {
    const sy = Math.max(0, Math.min(sh - 1, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(sh - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < dstW; x++) {
      const sx = Math.max(0, Math.min(sw - 1, (x + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(sw - 1, x0 + 1);
      const fx = sx - x0;

      const i00 = (y0 * sw + x0) * 4;
      const i10 = (y0 * sw + x1) * 4;
      const i01 = (y1 * sw + x0) * 4;
      const i11 = (y1 * sw + x1) * 4;
      const oi = (y * dstW + x) * 4;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      out[oi] = Math.round(sd[i00] * w00 + sd[i10] * w10 + sd[i01] * w01 + sd[i11] * w11);
      out[oi + 1] = Math.round(
        sd[i00 + 1] * w00 + sd[i10 + 1] * w10 + sd[i01 + 1] * w01 + sd[i11 + 1] * w11,
      );
      out[oi + 2] = Math.round(
        sd[i00 + 2] * w00 + sd[i10 + 2] * w10 + sd[i01 + 2] * w01 + sd[i11 + 2] * w11,
      );
      out[oi + 3] = 255;
    }
  }
  return out;
}

function cropRgba(src: RgbaImage, x: number, y: number, w: number, h: number, pad = 2): RgbaImage {
  const sx0 = Math.max(0, Math.floor(x) - pad);
  const sy0 = Math.max(0, Math.floor(y) - pad);
  const sx1 = Math.min(src.width, Math.ceil(x + w) + pad);
  const sy1 = Math.min(src.height, Math.ceil(y + h) + pad);
  const cw = Math.max(1, sx1 - sx0);
  const ch = Math.max(1, sy1 - sy0);
  const out = new Uint8Array(cw * ch * 4);
  for (let row = 0; row < ch; row++) {
    const srcOff = ((sy0 + row) * src.width + sx0) * 4;
    const dstOff = row * cw * 4;
    out.set(src.data.subarray(srcOff, srcOff + cw * 4), dstOff);
  }
  return { data: out, width: cw, height: ch };
}

function padWhiteRgba(src: RgbaImage, padX: number, padY: number): RgbaImage {
  const nw = src.width + padX * 2;
  const nh = src.height + padY * 2;
  const out = new Uint8Array(nw * nh * 4);
  out.fill(255);
  for (let row = 0; row < src.height; row++) {
    const srcOff = row * src.width * 4;
    const dstOff = ((row + padY) * nw + padX) * 4;
    out.set(src.data.subarray(srcOff, srcOff + src.width * 4), dstOff);
  }
  return { data: out, width: nw, height: nh };
}

/** Rotates RGBA image 90 degrees clockwise (turns bottom-to-top vertical CAD text into left-to-right). */
export function rotateRgba90CW(src: RgbaImage): RgbaImage {
  const nw = src.height;
  const nh = src.width;
  const out = new Uint8Array(nw * nh * 4);
  const sd = src.data;
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      const si = (y * src.width + x) * 4;
      const dx = src.height - 1 - y;
      const dy = x;
      const di = (dy * nw + dx) * 4;
      out[di] = sd[si];
      out[di + 1] = sd[si + 1];
      out[di + 2] = sd[si + 2];
      out[di + 3] = sd[si + 3];
    }
  }
  return { data: out, width: nw, height: nh };
}

/** Rotates RGBA image 90 degrees counter-clockwise (turns top-to-bottom vertical text into left-to-right). */
export function rotateRgba90CCW(src: RgbaImage): RgbaImage {
  const nw = src.height;
  const nh = src.width;
  const out = new Uint8Array(nw * nh * 4);
  const sd = src.data;
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      const si = (y * src.width + x) * 4;
      const dx = y;
      const dy = src.width - 1 - x;
      const di = (dy * nw + dx) * 4;
      out[di] = sd[si];
      out[di + 1] = sd[si + 1];
      out[di + 2] = sd[si + 2];
      out[di + 3] = sd[si + 3];
    }
  }
  return { data: out, width: nw, height: nh };
}

/**
 * Runs PP-OCRv4 DBNet text detection on an RGBA image and returns pixel-space bounding boxes.
 */
export async function detectTextBoxes(
  sessions: RapidOcrSessions,
  image: RgbaImage,
  options: { maxSideLen?: number; thresh?: number; boxThresh?: number } = {},
): Promise<Rect[]> {
  const maxSide = options.maxSideLen ?? 960;
  const thresh = options.thresh ?? 0.28;
  const boxThresh = options.boxThresh ?? 0.45;

  const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
  const scaledW = Math.max(32, Math.round(image.width * scale));
  const scaledH = Math.max(32, Math.round(image.height * scale));
  const padW = Math.ceil(scaledW / 32) * 32;
  const padH = Math.ceil(scaledH / 32) * 32;

  const resized =
    scaledW === image.width && scaledH === image.height
      ? image.data
      : resizeRgbaBilinear(image, scaledW, scaledH);

  // Build CHW float tensor (BGR order with ImageNet normalization matching PaddleOCR DBNet)
  const plane = padW * padH;
  const tensorData = new Float32Array(3 * plane);
  // Pre-fill padded border with white normalized values
  const whiteB = (1.0 - DET_MEAN[2]) / DET_STD[2];
  const whiteG = (1.0 - DET_MEAN[1]) / DET_STD[1];
  const whiteR = (1.0 - DET_MEAN[0]) / DET_STD[0];
  tensorData.fill(whiteB, 0, plane);
  tensorData.fill(whiteG, plane, plane * 2);
  tensorData.fill(whiteR, plane * 2, plane * 3);

  for (let y = 0; y < scaledH; y++) {
    for (let x = 0; x < scaledW; x++) {
      const si = (y * scaledW + x) * 4;
      const di = y * padW + x;
      const r = resized[si] / 255;
      const g = resized[si + 1] / 255;
      const b = resized[si + 2] / 255;
      tensorData[di] = (b - DET_MEAN[2]) / DET_STD[2];
      tensorData[plane + di] = (g - DET_MEAN[1]) / DET_STD[1];
      tensorData[plane * 2 + di] = (r - DET_MEAN[0]) / DET_STD[0];
    }
  }

  const inputName = sessions.detSession.inputNames[0];
  const outputName = sessions.detSession.outputNames[0];
  const inputTensor = new sessions.ort.Tensor('float32', tensorData, [1, 3, padH, padW]);
  const outputs = await sessions.detSession.run({ [inputName]: inputTensor });
  const probMap = outputs[outputName].data as Float32Array;

  // Extract 8-connected components above threshold within valid (scaledW x scaledH) area
  const visited = new Uint8Array(scaledW * scaledH);
  const queueX = new Int32Array(scaledW * scaledH);
  const queueY = new Int32Array(scaledW * scaledH);
  const boxes: Rect[] = [];

  for (let y = 0; y < scaledH; y++) {
    for (let x = 0; x < scaledW; x++) {
      const vi = y * scaledW + x;
      if (visited[vi] || probMap[y * padW + x] < thresh) continue;

      let head = 0;
      let tail = 0;
      visited[vi] = 1;
      queueX[tail] = x;
      queueY[tail] = y;
      tail++;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let sumProb = 0;
      let count = 0;

      while (head < tail) {
        const cx = queueX[head];
        const cy = queueY[head];
        head++;
        sumProb += probMap[cy * padW + cx];
        count++;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        for (let dy = -1; dy <= 1; dy++) {
          const ny = cy + dy;
          if (ny < 0 || ny >= scaledH) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx;
            if (nx < 0 || nx >= scaledW) continue;
            const nvi = ny * scaledW + nx;
            if (!visited[nvi] && probMap[ny * padW + nx] >= thresh) {
              visited[nvi] = 1;
              queueX[tail] = nx;
              queueY[tail] = ny;
              tail++;
            }
          }
        }
      }

      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      if (bw < 3 || bh < 3 || count < 6) continue;
      if (sumProb / count < boxThresh) continue;

      // DBNet unclip expansion: tighter along minor axis so densely stacked CAD rows don't overlap
      const minor = Math.min(bw, bh);
      const expandX = Math.max(2, minor * (bw >= bh ? 0.52 : 0.22));
      const expandY = Math.max(1.5, minor * (bw >= bh ? 0.22 : 0.52));

      const rx = Math.max(0, (minX - expandX) / scale);
      const ry = Math.max(0, (minY - expandY) / scale);
      const rx2 = Math.min(image.width, (maxX + 1 + expandX) / scale);
      const ry2 = Math.min(image.height, (maxY + 1 + expandY) / scale);
      if (rx2 - rx >= 4 && ry2 - ry >= 4) {
        boxes.push({ x: rx, y: ry, width: rx2 - rx, height: ry2 - ry });
      }
    }
  }

  return boxes;
}

/**
 * Runs PP-OCRv4 CRNN recognition on a single text-line crop (horizontal left-to-right).
 */
export async function recognizeLineRgba(
  sessions: RapidOcrSessions,
  crop: RgbaImage,
): Promise<{ text: string; confidence: number }> {
  const recH = 48;
  const aspect = crop.width / Math.max(1, crop.height);
  const recW = Math.max(16, Math.min(640, Math.ceil(recH * aspect)));
  const resized = resizeRgbaBilinear(crop, recW, recH);

  const plane = recW * recH;
  const tensorData = new Float32Array(3 * plane);
  for (let y = 0; y < recH; y++) {
    for (let x = 0; x < recW; x++) {
      const si = (y * recW + x) * 4;
      const di = y * recW + x;
      // PaddleOCR PP-OCRv4 rec input: BGR in [-1, 1]
      tensorData[di] = (resized[si + 2] / 255 - 0.5) / 0.5;
      tensorData[plane + di] = (resized[si + 1] / 255 - 0.5) / 0.5;
      tensorData[plane * 2 + di] = (resized[si] / 255 - 0.5) / 0.5;
    }
  }

  const inputName = sessions.recSession.inputNames[0];
  const outputName = sessions.recSession.outputNames[0];
  const inputTensor = new sessions.ort.Tensor('float32', tensorData, [1, 3, recH, recW]);
  const outputs = await sessions.recSession.run({ [inputName]: inputTensor });
  const out = outputs[outputName];
  const data = out.data as Float32Array;
  const dims = out.dims; // [1, T, C]
  const steps = Number(dims[1]);
  const classes = Number(dims[2]);
  const dict = sessions.dict;

  let prevIdx = -1;
  let text = '';
  let scoreSum = 0;
  let charCount = 0;

  for (let t = 0; t < steps; t++) {
    const offset = t * classes;
    let bestIdx = 0;
    let bestVal = data[offset];
    for (let c = 1; c < classes; c++) {
      const v = data[offset + c];
      if (v > bestVal) {
        bestVal = v;
        bestIdx = c;
      }
    }
    if (bestIdx !== 0 && bestIdx !== prevIdx) {
      const ch = dict[bestIdx] ?? '';
      if (ch) {
        text += ch;
        scoreSum += bestVal;
        charCount++;
      }
    }
    prevIdx = bestIdx;
  }

  return {
    text: text
      .trim()
      .replace(/^[,;:·]+(?=[+-]?\d|\[|Ø|Φ)/, '')
      .replace(/(?<=\d)[.,;:]+$/, ''),
    confidence: charCount > 0 ? scoreSum / charCount : 0,
  };
}

function boxCenterInsideRect(box: Rect, container: Rect, pad = 2): boolean {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  return (
    cx >= container.x - pad &&
    cx <= container.x + container.width + pad &&
    cy >= container.y - pad &&
    cy <= container.y + container.height + pad
  );
}

/**
 * Rescues leading 'Ø' (diameter) and '▽'/'▼' (key-characteristic triangle) symbols that PP-OCRv4
 * misreads or drops (both 'Ø' and '▽' are absent from ppocr_keys_v1.txt) by visually verifying
 * the leading glyph inside the upright RGBA crop.
 */
function repairLeadingSymbolsOcrText(text: string, uprightCrop: RgbaImage): string {
  let t = text.trim();
  if (!t) return t;

  // 1. Verify leading ▽ / ▼ key-characteristic triangle (PP-OCRv4 misreads ▽ as V/v/Y/▼ or drops it!)
  const leadingTriMisread = t.match(/^[VvYy∇▽▼]\s*(?=(?:\d|S?Ø|SR|R\s*\d|[\[【]|减|厚|深|壁|槽|倒))/);
  const startsWithDimBody = /^(?:\d|S?Ø|SR|R\s*\d|[\[【])/.test(t);
  if (leadingTriMisread || startsWithDimBody) {
    const detectedTri = detectLeadingKeyTriangleInRgba(uprightCrop);
    if (detectedTri) {
      if (leadingTriMisread) {
        t = `${detectedTri}${t.slice(1).trimStart()}`;
      } else {
        t = `${detectedTri}${t}`;
      }
      return t;
    }
  }

  // 2. Impossible leading zero on a dimension (e.g. "026", "08.5", "00.2", "00.05") or O/Q before digits -> Ø
  if (/^(?:0\d|O\d|Q\d|80\.)/.test(t) && hasLeadingDiameterGlyphInRgba(uprightCrop)) {
    return `Ø${t.slice(1)}`;
  }
  // 3. Quantity-prefixed Ø misread as 0/O/Q (e.g. "2*04.5" -> "2*Ø4.5", "2*03.32±0.2" -> "2*Ø3.32±0.2", "4-010" -> "4-Ø10")
  // Real CAD dimensions after a multiplier (*, x, -) never have a zero-padded integer like "04.5" or "010".
  t = t.replace(/^(\d+\s*[*xX-]\s*)[0OQ](?=[1-9]\d*(?:\.\d+)?(?:\s*[±+-]|$))/, '$1Ø');
  return t;
}

/**
 * Detects multi-compartment GD&T feature control frames directly in raster pixels,
 * classifies Compartment 0 among the 14 special symbols, runs CRNN cleanly on border-free
 * Compartment 1 (and optional datum compartments), and returns unified GD&T OcrTextBoxes.
 */
async function recognizeRasterGdtFrameBoxes(
  sessions: RapidOcrSessions,
  cleaned: RgbaImage,
): Promise<{ boxes: OcrTextBox[]; frameRects: Rect[] }> {
  const rasterFrames = detectRasterGdtFrames(cleaned);
  if (!rasterFrames.length) return { boxes: [], frameRects: [] };

  const boxes: OcrTextBox[] = [];
  const frameRects: Rect[] = [];

  for (const frame of rasterFrames) {
    const comp1Rect = frame.compartments[1];
    if (!comp1Rect || comp1Rect.width < 3 || comp1Rect.height < 3) continue;

    let comp1Crop = cropRgba(cleaned, comp1Rect.x, comp1Rect.y, comp1Rect.width, comp1Rect.height, 0);
    if (frame.orientation === 270) {
      comp1Crop = rotateRgba90CW(comp1Crop);
    }
    if (!hasMeaningfulDarkInk(comp1Crop)) continue;

    const comp1Res = await recognizeLineRgba(sessions, padWhiteRgba(comp1Crop, 10, 8));
    if (!comp1Res.text || comp1Res.confidence < 0.35) continue;

    const valText = repairLeadingSymbolsOcrText(comp1Res.text, comp1Crop)
      .replace(/[∅⌀ΦφϕФфøθ]/g, 'Ø')
      .trim();
    if (!/^(?:S?Ø)?\s*\d+(?:\.\d+)?/.test(valText)) continue;

    // Extract optional datum letters from compartments 2..K-1
    const datums: string[] = [];
    for (let k = 2; k < frame.compartments.length; k++) {
      const cr = frame.compartments[k];
      if (cr.width < 3 || cr.height < 3) continue;
      let dc = cropRgba(cleaned, cr.x, cr.y, cr.width, cr.height, 0);
      if (frame.orientation === 270) dc = rotateRgba90CW(dc);
      if (!hasMeaningfulDarkInk(dc)) continue;
      const dr = await recognizeLineRgba(sessions, padWhiteRgba(dc, 10, 8));
      const tok = dr.text.trim().toUpperCase();
      if (dr.confidence >= 0.4 && /^[A-Z]\d?(?:-[A-Z]\d?)?$/.test(tok)) {
        datums.push(tok);
      }
    }

    const fullText = datums.length
      ? `${frame.detectedSymbol} ${valText} ${datums.join(' ')}`
      : `${frame.detectedSymbol} ${valText}`;
    boxes.push({
      text: fullText,
      bbox: frame.bbox,
      confidence: Math.max(0.75, (frame.symbolConfidence + comp1Res.confidence) / 2),
      angleDeg: frame.orientation,
    });
    frameRects.push(frame.bbox);
  }

  return { boxes, frameRects };
}

/**
 * Full PP-OCRv4 Det + Rec pipeline over a tile or page image.
 * Automatically detects raster GD&T feature control frames (14 special symbols),
 * rotates tall vertical text boxes 90° CW, and verifies leading Ø diameter glyphs.
 */
export async function recognizeImageBoxes(
  sessions: RapidOcrSessions,
  image: RgbaImage,
  options: { maxSideLen?: number; minConfidence?: number } = {},
): Promise<OcrTextBox[]> {
  const cleaned = stripLightCadLines(image);
  if (!hasMeaningfulDarkInk(cleaned)) return [];

  const minConf = options.minConfidence ?? 0.45;
  const gdtHit = await recognizeRasterGdtFrameBoxes(sessions, cleaned);
  const detBoxes = await detectTextBoxes(sessions, cleaned, {
    maxSideLen: options.maxSideLen ?? 960,
  });

  const results: OcrTextBox[] = [...gdtHit.boxes];
  for (const box of detBoxes) {
    if (gdtHit.frameRects.some((fr) => boxCenterInsideRect(box, fr, 2))) continue;
    const rawCrop = cropRgba(cleaned, box.x, box.y, box.width, box.height, 2);
    const isTall = box.height > box.width * 1.35;
    if (isTall) {
      // Try 90° CW first (standard bottom-to-top CAD vertical text), fallback to 90° CCW
      const rotCw = rotateRgba90CW(rawCrop);
      const cw = padWhiteRgba(rotCw, 8, 6);
      const resCw = await recognizeLineRgba(sessions, cw);
      let best = { ...resCw, angleDeg: 270, upright: rotCw };
      if (resCw.confidence < 0.72) {
        const rotCcw = rotateRgba90CCW(rawCrop);
        const ccw = padWhiteRgba(rotCcw, 8, 6);
        const resCcw = await recognizeLineRgba(sessions, ccw);
        if (resCcw.confidence > best.confidence + 0.05) {
          best = { ...resCcw, angleDeg: 90, upright: rotCcw };
        }
      }
      if (best.text && best.confidence >= minConf) {
        const repaired = repairLeadingSymbolsOcrText(best.text, best.upright);
        results.push({ text: repaired, bbox: box, confidence: best.confidence, angleDeg: best.angleDeg });
      }
    } else {
      const padded = padWhiteRgba(rawCrop, 8, 6);
      const res = await recognizeLineRgba(sessions, padded);
      if (res.text && res.confidence >= minConf) {
        const repaired = repairLeadingSymbolsOcrText(res.text, rawCrop);
        results.push({ text: repaired, bbox: box, confidence: res.confidence, angleDeg: 0 });
      }
    }
  }
  return results;
}

/**
 * Specialized region OCR for user-dragged marquee crops:
 * 1. Strips bright cyan/yellow CAD construction lines and aborts immediately on blank/border-only crops.
 * 2. Detects raster GD&T feature control frames (all 14 special symbols + value + datums).
 * 3. Runs DBNet Det+Rec (preserving multi-dimension and stacked +0.3/-0 multi-line layouts) + Ø verification.
 * 4. Only falls back to direct single-line Rec on compact tight crops when confidence >= 0.72 and
 *    contains an actual digit or GD&T symbol — preventing phantom "二" / "一" hallucinations.
 */
export async function recognizeRegionCrop(
  sessions: RapidOcrSessions,
  image: RgbaImage,
): Promise<OcrTextBox[]> {
  const cleaned = stripLightCadLines(image);
  if (!hasMeaningfulDarkInk(cleaned)) {
    return [];
  }

  // Upscale small region crops so tiny vertical tolerances (+0.3 / -0) and GD&T symbols remain sharp
  const minDim = Math.min(cleaned.width, cleaned.height);
  const maxDim = Math.max(cleaned.width, cleaned.height);
  const upScale = minDim < 120 && maxDim < 520 ? Math.min(2.4, 150 / Math.max(1, minDim)) : 1;
  const workImg: RgbaImage =
    upScale > 1.05
      ? {
          data: resizeRgbaBilinear(
            cleaned,
            Math.round(cleaned.width * upScale),
            Math.round(cleaned.height * upScale),
          ),
          width: Math.round(cleaned.width * upScale),
          height: Math.round(cleaned.height * upScale),
        }
      : cleaned;

  // Add white margin so DBNet doesn't clip edge digits
  const pad = Math.round(20 * upScale);
  const padded = padWhiteRgba(workImg, pad, pad);

  const gdtHit = await recognizeRasterGdtFrameBoxes(sessions, padded);
  let detBoxes = await detectTextBoxes(sessions, padded, {
    maxSideLen: 1280,
    thresh: 0.24,
    boxThresh: 0.42,
  });
  // Secondary sensitive DBNet pass for thin CAD TrueType/SHX strokes or tiny single/two-digit dimensions
  if (detBoxes.length === 0 && gdtHit.boxes.length === 0) {
    detBoxes = await detectTextBoxes(sessions, padded, {
      maxSideLen: 1280,
      thresh: 0.17,
      boxThresh: 0.28,
    });
  }

  const detResults: OcrTextBox[] = [...gdtHit.boxes];
  for (const box of detBoxes) {
    if (gdtHit.frameRects.some((fr) => boxCenterInsideRect(box, fr, 2))) continue;
    const rawCrop = cropRgba(padded, box.x, box.y, box.width, box.height, 2);
    if (!hasMeaningfulDarkInk(rawCrop)) continue;
    const isTall = box.height > box.width * 1.25;
    if (isTall) {
      const rotCw = rotateRgba90CW(rawCrop);
      const cw = padWhiteRgba(rotCw, 10, 8);
      const resCw = await recognizeLineRgba(sessions, cw);
      let best = { ...resCw, angleDeg: 270, upright: rotCw };
      if (resCw.confidence < 0.72) {
        const rotCcw = rotateRgba90CCW(rawCrop);
        const ccw = padWhiteRgba(rotCcw, 10, 8);
        const resCcw = await recognizeLineRgba(sessions, ccw);
        if (resCcw.confidence > best.confidence + 0.05) {
          best = { ...resCcw, angleDeg: 90, upright: rotCcw };
        }
      }
      const repaired = repairLeadingSymbolsOcrText(best.text, best.upright);
      const hasDigitOrGdt = /[\d⏥▱⌖◎○⌭⏤⊥∥∠↗⌰⌒⌓⌯▽▼]/.test(repaired);
      const threshold = hasDigitOrGdt ? 0.42 : 0.62;
      if (repaired && best.confidence >= threshold) {
        detResults.push({ text: repaired, bbox: box, confidence: best.confidence, angleDeg: best.angleDeg });
      }
    } else {
      const paddedCrop = padWhiteRgba(rawCrop, 10, 8);
      const res = await recognizeLineRgba(sessions, paddedCrop);
      const repaired = repairLeadingSymbolsOcrText(res.text, rawCrop);
      const hasDigitOrGdt = /[\d⏥▱⌖◎○⌭⏤⊥∥∠↗⌰⌒⌓⌯▽▼]/.test(repaired);
      const threshold = hasDigitOrGdt ? 0.42 : 0.62;
      if (repaired && res.confidence >= threshold) {
        detResults.push({ text: repaired, bbox: box, confidence: res.confidence, angleDeg: 0 });
      }
    }
  }

  const mappedDet = detResults
    .map((r) => ({
      ...r,
      bbox: {
        x: Math.max(0, (r.bbox.x - pad) / upScale),
        y: Math.max(0, (r.bbox.y - pad) / upScale),
        width: Math.min(cleaned.width, r.bbox.width / upScale),
        height: Math.min(cleaned.height, r.bbox.height / upScale),
      },
    }))
    .filter((r) => r.text.length > 0);

  if (mappedDet.length > 0) {
    return mappedDet;
  }

  // Fallback for single-line dimension or engineering callout crops missed by DBNet:
  // First trim excess whitespace to the tight dark-ink bounds so loose marquee drags stay razor-sharp!
  const inkBounds = findDarkInkBounds(cleaned);
  if (!inkBounds) return [];
  const tightCrop = cropRgba(cleaned, inkBounds.x, inkBounds.y, inkBounds.width, inkBounds.height, 4);
  const tightMin = Math.min(tightCrop.width, tightCrop.height);
  const tightMax = Math.max(tightCrop.width, tightCrop.height);
  const isCompactSingleLine = tightMin <= 220 && tightMax <= 960;
  if (!isCompactSingleLine) {
    return [];
  }

  const candidates: Array<{ text: string; confidence: number; angleDeg: number; upright: RgbaImage }> = [];
  const isTall = tightCrop.height > tightCrop.width * 1.25;

  if (!isTall) {
    const r0 = await recognizeLineRgba(sessions, padWhiteRgba(tightCrop, 10, 8));
    candidates.push({ ...r0, angleDeg: 0, upright: tightCrop });
  }
  if (isTall || (candidates[0]?.confidence ?? 0) < 0.78) {
    const rotCw = rotateRgba90CW(tightCrop);
    const rCw = await recognizeLineRgba(sessions, padWhiteRgba(rotCw, 10, 8));
    candidates.push({ ...rCw, angleDeg: 270, upright: rotCw });
    const rotCcw = rotateRgba90CCW(tightCrop);
    const rCcw = await recognizeLineRgba(sessions, padWhiteRgba(rotCcw, 10, 8));
    candidates.push({ ...rCcw, angleDeg: 90, upright: rotCcw });
  }
  if (isTall && candidates.every((c) => c.confidence < 0.75)) {
    const r0 = await recognizeLineRgba(sessions, padWhiteRgba(tightCrop, 10, 8));
    candidates.push({ ...r0, angleDeg: 0, upright: tightCrop });
  }

  candidates.sort((a, b) => b.confidence - a.confidence);
  const best = candidates[0];
  const repairedBest = best ? repairLeadingSymbolsOcrText(best.text, best.upright) : '';
  const isLineHallucination = /^[一二三丨|—\-_=~·.,:;'`]+$/.test(repairedBest);
  const hasDigitOrGdt = /[\d⏥▱⌖◎○⌭⏤⊥∥∠↗⌰⌒⌓⌯▽▼]/.test(repairedBest);
  const meaningfulNonDigitText =
    !isLineHallucination &&
    (repairedBest.match(/[\u4e00-\u9fa5A-Za-z]/g)?.length ?? 0) >= 2;
  if (
    best &&
    repairedBest &&
    !isLineHallucination &&
    ((hasDigitOrGdt && best.confidence >= 0.56) ||
      (meaningfulNonDigitText && best.confidence >= 0.72))
  ) {
    return [
      {
        text: repairedBest,
        bbox: inkBounds,
        confidence: best.confidence,
        angleDeg: best.angleDeg,
      },
    ];
  }

  return [];
}

/**
 * Deduplicates OCR text boxes coming from overlapping page tiles.
 */
export function deduplicateOcrBoxes(boxes: OcrTextBox[]): OcrTextBox[] {
  const sorted = [...boxes].sort((a, b) => b.confidence - a.confidence);
  const kept: OcrTextBox[] = [];

  for (const box of sorted) {
    const duplicate = kept.some((other) => {
      const ix1 = Math.max(box.bbox.x, other.bbox.x);
      const iy1 = Math.max(box.bbox.y, other.bbox.y);
      const ix2 = Math.min(box.bbox.x + box.bbox.width, other.bbox.x + other.bbox.width);
      const iy2 = Math.min(box.bbox.y + box.bbox.height, other.bbox.y + other.bbox.height);
      const interW = Math.max(0, ix2 - ix1);
      const interH = Math.max(0, iy2 - iy1);
      const interArea = interW * interH;
      if (interArea <= 0) return false;
      const areaA = Math.max(1, box.bbox.width * box.bbox.height);
      const areaB = Math.max(1, other.bbox.width * other.bbox.height);
      const iou = interArea / (areaA + areaB - interArea);
      const overlapMin = interArea / Math.min(areaA, areaB);
      return iou > 0.42 || overlapMin > 0.72;
    });
    if (!duplicate) kept.push(box);
  }
  return kept;
}
