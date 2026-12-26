import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { WORKBENCH_TOOLS, getWorkbenchToolById } from "../src/workbench/registry";
import { readEditablePdf, writePdf } from "../src/workbench/tools/pdf-balloon/core/editable-pdf";
import {
  isValidPdfBinaryResource,
  looksLikeHtmlDocument,
} from "../src/workbench/tools/pdf-balloon/core/pdf-resource-validation";
import {
  DEFAULT_PAGE_SPACING,
  nearestPage,
  pageLayout,
  parseRange,
  visiblePages,
} from "../src/workbench/tools/pdf-balloon/core/geometry";
import { historyReducer } from "../src/workbench/tools/pdf-balloon/core/history";
import {
  DEFAULT_LINKED_FIELDS,
  markerBoxSize,
  resizeStyle,
  scaleLinkedStyle,
} from "../src/workbench/tools/pdf-balloon/core/marker-size";
import { normalizePreferences } from "../src/workbench/tools/pdf-balloon/core/preferences";
import { IMAGE_BUDGETS } from "../src/workbench/tools/pdf-balloon/core/image-budget";
import {
  imageDpiLimit,
  imagePlan,
  resolveExcelImageFormat,
} from "../src/workbench/tools/pdf-balloon/core/image-plan";
import { PNGStreamEncoder } from "../src/workbench/tools/pdf-balloon/core/codecs/png-stream";
import { DEFAULT_CACHE_LIMIT_MB } from "../src/workbench/tools/pdf-balloon/core/drafts";
import {
  BUILTIN_TOLERANCE_STANDARDS,
  DEFAULT_STANDARD_ID,
  LEGACY_STANDARD_ID,
  SPECIAL_TOLERANCE_SYMBOLS,
  classifyKeySymbolPrefix,
  dimensionDetailedLabel,
  dimensionSourceLabel,
  formatDimensionParts,
  formatDimensionSummary,
  isKeyDimension,
  lookupTolerance,
  matchesKeySymbolFilter,
  parseDimensionText,
  recalculateMarkerDimension,
  resolveActiveToleranceStandard,
} from "../src/workbench/tools/pdf-balloon/core/tolerance-rules";
import {
  classifyGdtSymbolFromStrokes,
  classifyVectorGlyphKeyTriangle,
  decodeCadGdtFontText,
  isVectorGlyphDiameterSymbol,
  type GdtSymbolChar,
  type SimpleSegment,
} from "../src/workbench/tools/pdf-balloon/core/gdt-symbols";
import { detectVectorGdtFramesFromPrimitives } from "../src/workbench/tools/pdf-balloon/core/gdt-frames";
import {
  detectLeadingKeyTriangleInRgba,
  detectRasterGdtFrames,
  hasLeadingDiameterGlyphInRgba,
} from "../src/workbench/tools/pdf-balloon/core/gdt-raster";
import {
  deleteAndRenumberMarkers,
  renumberMarkersByReadingOrder,
  renumberMarkersSequential,
  sortItemsByReadingOrder,
} from "../src/workbench/tools/pdf-balloon/core/renumber";
import {
  analyzePdfPageVector,
  bindMarkersToCandidatesExclusive,
  buildAutoBalloonMarkers,
  buildVectorDimensionCandidates,
  computeLeaderLineSegment,
  computeWeightedSpanFractions,
  filterKeyDimensionCandidates,
  findNearestDimensionCandidate,
  ocrBoxesToTextSpans,
  segmentIntersectsRect,
  type VectorTextSpan,
} from "../src/workbench/tools/pdf-balloon/core/vector-extract";
import { resolveReadyOcrModel } from "../src/workbench/tools/pdf-balloon/core/ocr-models";
import {
  deduplicateOcrBoxes,
  findDarkInkBounds,
  hasMeaningfulDarkInk,
  stripLightCadLines,
} from "../src/workbench/tools/pdf-balloon/core/rapidocr-core";
import {
  buildVectorStrokeGlyphs,
  buildVectorStrokeWordRuns,
  findHorizontalColonMarkers,
  mergeHorizontalScaleRatioWithGlyphs,
  postProcessVectorStrokeRec,
  rasterizeWordRunUpright,
  type CandidateVectorStroke,
} from "../src/workbench/tools/pdf-balloon/core/vector-strokes";
import { buildCmmExcelBytes } from "../src/workbench/tools/pdf-balloon/core/cmm-excel";
import { DEFAULT_STYLE, type Marker } from "../src/workbench/tools/pdf-balloon/types";
import {
  PRIMARY_CODE_LETTERS,
  STANDARD_AQL_VALUES,
} from "../src/workbench/tools/aql-sampling/core/tables";
import {
  compareAllSeverities,
  evaluateDefectCount,
  evaluateMultiClassLot,
  resolveSamplingPlan,
} from "../src/workbench/tools/aql-sampling/core/engine";
import {
  binomialCdf,
  computeAcceptanceProbability,
  computeOcAnalytics,
} from "../src/workbench/tools/aql-sampling/core/statistics";
import {
  createInitialSwitchingTracker,
  recordSwitchingLot,
} from "../src/workbench/tools/aql-sampling/core/switching";
import {
  buildAqlExcelBlob,
  buildInspectionSummaryText,
} from "../src/workbench/tools/aql-sampling/core/export";
import { createDefaultDefectClasses } from "../src/workbench/tools/aql-sampling/core/presets";
import {
  IMR_CONSTANTS,
  computeC4,
  getSubgroupConstants,
} from "../src/workbench/tools/spc-cpk/core/constants";
import {
  computeNormalityTest,
  inverseNormalCdf,
  normalCdf,
} from "../src/workbench/tools/spc-cpk/core/statistics";
import { detectNelsonViolations } from "../src/workbench/tools/spc-cpk/core/nelson";
import { runSpcAnalysis } from "../src/workbench/tools/spc-cpk/core/engine";
import {
  parseExcelArrayBuffer,
  parseRawMeasurements,
} from "../src/workbench/tools/spc-cpk/core/parser";
import { SPC_SCENE_PRESETS } from "../src/workbench/tools/spc-cpk/core/presets";
import {
  buildSpcExcelBlob,
  buildSpcSummaryText,
} from "../src/workbench/tools/spc-cpk/core/export";
import {
  evaluateMeasurement,
  lookupIso2768Angular,
  lookupIso2768Geom,
  lookupIso2768Linear,
} from "../src/workbench/tools/iso-tolerance/core/iso2768";
import {
  getItMicrons,
  parseIso286Notation,
  recommendItGradesForTolerance,
  resolveIso286Fit,
  resolveIso286Zone,
} from "../src/workbench/tools/iso-tolerance/core/iso286Engine";
import {
  resolveChecksheetItem,
  summarizeChecksheet,
} from "../src/workbench/tools/iso-tolerance/core/inspector";
import { CHECKSHEET_SCENE_PRESETS } from "../src/workbench/tools/iso-tolerance/core/presets";
import {
  buildChecksheetExcelBlob,
  buildChecksheetSummaryText,
  buildFitSummaryText,
  buildIso2768SummaryText,
  buildToleranceHistoryExcelBlob,
} from "../src/workbench/tools/iso-tolerance/core/export";
import {
  computeStockLedger,
  createEmptyLedgerState,
  deleteStockItem,
  deleteTransaction,
  isTimestampInDateRange,
  normalizeDateTimeString,
  registerTransaction,
  updateTransaction,
  upsertStockItem,
} from "../src/workbench/tools/stock-ledger/core/engine";
import { createSampleStockLedgerState } from "../src/workbench/tools/stock-ledger/core/presets";
import {
  buildStockLedgerExcelBlob,
  buildStockSummaryText,
  importStockSpreadsheet,
} from "../src/workbench/tools/stock-ledger/core/export";

async function main() {
  // 1. Registry checks
  const ids = new Set(WORKBENCH_TOOLS.map((t) => t.id));
  assert.equal(ids.size, WORKBENCH_TOOLS.length, "Duplicate workbench tool IDs");
  const pdfTool = getWorkbenchToolById("pdf-balloon");
  assert.ok(pdfTool && pdfTool.status === "ready" && typeof pdfTool.load === "function");
  assert.equal(DEFAULT_CACHE_LIMIT_MB, 1024, "Default workbench cache cap should be 1 GB (1024 MB)");
  console.log("✅ Workbench registry & 1 GB default cache cap checks passed");

  // 2. Editable & flattened PDF vector roundtrip
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]);
  const baseBytes = await doc.save();

  const sampleMarkers = [
    {
      ...DEFAULT_STYLE,
      id: "m-1",
      page: 1,
      x: 120,
      y: 240,
      number: 1,
      pdfX: 120,
      pdfY: 602,
      pdfScale: 1,
      rotation: 0,
    },
    {
      ...DEFAULT_STYLE,
      id: "m-2",
      page: 1,
      x: 310,
      y: 410,
      number: 2,
      borderColor: "#2563eb",
      textColor: "#2563eb",
      fillColor: null,
      pdfX: 310,
      pdfY: 432,
      pdfScale: 1,
      rotation: 0,
    },
    {
      ...DEFAULT_STYLE,
      id: "m-3",
      page: 1,
      x: 420,
      y: 510,
      number: 3,
      size: 0,
      textSize: 12,
      pdfX: 420,
      pdfY: 332,
      pdfScale: 1,
      rotation: 0,
    },
  ];

  const flatBytes = await writePdf(baseBytes, sampleMarkers, { editable: false });
  assert.ok(flatBytes.byteLength > baseBytes.byteLength, "Flattened PDF should contain drawn balloons");

  const editableBytes = await writePdf(baseBytes, sampleMarkers, {
    editable: true,
    nextNumber: 4,
  });
  const recovered = await readEditablePdf(editableBytes);
  assert.equal(recovered.nextNumber, 4);
  assert.equal(recovered.markers?.length, 3);
  assert.equal(recovered.markers?.[0].number, 1);
  assert.equal(recovered.markers?.[1].borderColor, "#2563eb");
  assert.equal(recovered.markers?.[1].fillColor, null);
  assert.equal(recovered.markers?.[2].size, 0);
  assert.equal(recovered.markers?.[2].textSize, 12);
  console.log("✅ Editable & flattened vector PDF roundtrip (incl. 0pt pure-number mode) passed");

  // 3. Geometry & pagination
  const pages = [
    { number: 1, width: 600, height: 800, rotation: 0 },
    { number: 2, width: 600, height: 800, rotation: 0 },
    { number: 3, width: 600, height: 800, rotation: 0 },
  ];
  const layout = pageLayout(pages, 1, DEFAULT_PAGE_SPACING);
  assert.equal(layout.offsets.length, 3);
  assert.deepEqual(visiblePages(layout.offsets, pages, 1, 0, 700, 100), [0]);
  assert.equal(nearestPage(layout.offsets, pages, 1, 1200), 1);
  assert.deepEqual(parseRange("1-2,3", 3), [1, 2, 3]);
  console.log("✅ PDF geometry & range parser checks passed");

  // 4. Grouped undo/redo history & linked resize
  const group = {};
  let hist = historyReducer(
    { items: [], defaults: DEFAULT_STYLE, past: [], future: [] },
    {
      type: "commit",
      group,
      update: (s) => ({
        ...s,
        defaults: resizeStyle(s.defaults, s.defaults, 4, true),
      }),
    }
  );
  hist = historyReducer(hist, {
    type: "commit",
    group,
    update: (s, base) => ({
      ...s,
      defaults: resizeStyle(s.defaults, base.defaults, 4, true),
    }),
  });
  assert.equal(hist.past.length, 1, "Grouped resize should collapse into a single undo step");
  assert.equal(hist.defaults.size, 36);
  hist = historyReducer(hist, { type: "undo" });
  assert.equal(hist.defaults.size, DEFAULT_STYLE.size);

  // 0pt pure-number mode, 0.1pt precision, 0.1pt textSize min, and 2-way / 3-way selective linking
  const all3 = DEFAULT_LINKED_FIELDS;
  assert.deepEqual(all3, { size: true, textSize: true, borderWidth: true });

  // 3-way linked scaling preserves clean 1-decimal ratios across circle, text & border
  const scaledDown3 = scaleLinkedStyle(DEFAULT_STYLE, DEFAULT_STYLE, "size", 6.4, all3);
  assert.equal(scaledDown3.size, 6.4);
  assert.equal(scaledDown3.textSize, 3.2, "Should round cleanly to 0.1pt (no 6.5828 float artifacts)");
  assert.equal(scaledDown3.borderWidth, 0.3, "Border should scale proportionally when 3-way linked");

  // Tiny 0.2pt circle -> 0.1pt text & 0.1pt border (textSize minimum is now 0.1pt)
  const tiny = scaleLinkedStyle(DEFAULT_STYLE, DEFAULT_STYLE, "size", 0.2, all3);
  assert.equal(tiny.size, 0.2);
  assert.equal(tiny.textSize, 0.1);
  assert.equal(tiny.borderWidth, 0.1);

  // 2-way linked (circle + text only, border stays independent!)
  const twoWay = { size: true, textSize: true, borderWidth: false };
  const scaled2 = scaleLinkedStyle(DEFAULT_STYLE, DEFAULT_STYLE, "size", 14, twoWay);
  assert.equal(scaled2.size, 14);
  assert.equal(scaled2.textSize, 7);
  assert.equal(scaled2.borderWidth, DEFAULT_STYLE.borderWidth, "Unlinked border must remain untouched");
  const borderOnly = scaleLinkedStyle(DEFAULT_STYLE, DEFAULT_STYLE, "borderWidth", 3, twoWay);
  assert.equal(borderOnly.borderWidth, 3);
  assert.equal(borderOnly.size, DEFAULT_STYLE.size);
  assert.equal(borderOnly.textSize, DEFAULT_STYLE.textSize);

  // 2-way linked (circle + border only, text stays independent!)
  const circleBorder = { size: true, textSize: false, borderWidth: true };
  const scaledCB = scaleLinkedStyle(DEFAULT_STYLE, DEFAULT_STYLE, "size", 14, circleBorder);
  assert.equal(scaledCB.size, 14);
  assert.equal(scaledCB.textSize, DEFAULT_STYLE.textSize);
  assert.equal(scaledCB.borderWidth, 0.8);

  // Driving from textSize scales linked circle & border cleanly
  const drivenByText = scaleLinkedStyle(DEFAULT_STYLE, DEFAULT_STYLE, "textSize", 7, all3);
  assert.equal(drivenByText.size, 14);
  assert.equal(drivenByText.textSize, 7);
  assert.equal(drivenByText.borderWidth, 0.8);

  // Wheel 0.1pt step & 0pt pure-number divide-by-zero safety
  const wheelStep = resizeStyle(DEFAULT_STYLE, DEFAULT_STYLE, -0.1, all3);
  assert.equal(wheelStep.size, 27.9);
  const zeroMarker = resizeStyle(DEFAULT_STYLE, DEFAULT_STYLE, -50, all3);
  assert.equal(zeroMarker.size, 0, "Circle size should clamp smoothly down to 0pt");
  assert.ok(Number.isFinite(zeroMarker.textSize) && zeroMarker.textSize >= 0.1);
  const grownFromZero = resizeStyle(zeroMarker, zeroMarker, 10, all3);
  assert.equal(grownFromZero.size, 10);
  assert.equal(grownFromZero.textSize, zeroMarker.textSize, "Growing from 0pt must not divide by zero");
  assert.ok(markerBoxSize({ size: 0, textSize: 14 }, 123) >= 14 * 1.4);
  assert.equal(markerBoxSize({ size: 28, textSize: 14 }, 1), 28);
  const normPrefs = normalizePreferences({ markerStyle: { size: 0, textSize: 0.1, borderWidth: 1.56 } });
  assert.equal(normPrefs.markerStyle.size, 0);
  assert.equal(normPrefs.markerStyle.textSize, 0.1);
  assert.equal(normPrefs.markerStyle.borderWidth, 1.6);
  assert.deepEqual(normPrefs.linkedFields, DEFAULT_LINKED_FIELDS);
  console.log("✅ Grouped undo/redo, 3-way/2-way selective linking, 0.1pt step & 0pt checks passed");

  // 5. Preferences & high-DPI streaming PNG encoder
  const prefs = normalizePreferences({ inspectorPlacement: "sidebar", editablePdf: true });
  assert.equal(prefs.inspectorPlacement, "sidebar");
  assert.equal(prefs.editablePdf, true);

  const dpiLimit = imageDpiLimit(pages[0], "png", IMAGE_BUDGETS.high);
  assert.ok(dpiLimit >= 600);
  const plan = imagePlan(pages[0], 10, "png", IMAGE_BUDGETS.safe);
  assert.equal(plan.tiled, true, "Large scale export should activate tiled streaming");

  const chunks: Uint8Array[] = [];
  const encoder = new PNGStreamEncoder(4, 2, 300, (b) => chunks.push(b));
  encoder.writeRows({ width: 4, height: 2, data: new Uint8Array(4 * 2 * 4).fill(255) });
  encoder.finish();
  const totalBytes = chunks.reduce((acc, c) => acc + c.byteLength, 0);
  assert.ok(totalBytes > 40, "PNG stream output should be non-empty");
  assert.equal(chunks[0][0], 137);
  assert.equal(chunks[0][1], 80); // 'P'
  assert.equal(chunks[0][2], 78); // 'N'
  assert.equal(chunks[0][3], 71); // 'G'
  console.log("✅ Preferences, tiled image plan, and streaming PNG codec checks passed");

  // 6. Strict CSS isolation audit
  const cssPath = path.resolve(
    process.cwd(),
    "src/workbench/tools/pdf-balloon/folio.css"
  );
  const css = fs.readFileSync(cssPath, "utf8");
  const badGlobalRules = css
    .split("\n")
    .filter((line) => /^(body|:root|html|button|input|select|kbd|fieldset)\s*[{,]/.test(line.trim()));
  assert.equal(
    badGlobalRules.length,
    0,
    `Found unscoped global CSS selectors in folio.css: ${badGlobalRules.join("; ")}`
  );
  console.log("✅ Strict CSS isolation audit passed (0 leaked global selectors)");

  // 7. AQL Sampling Calculator registry & exhaustive 2,496-cell master table audit
  const aqlTool = getWorkbenchToolById("aql-sampling");
  assert.ok(
    aqlTool && aqlTool.status === "ready" && aqlTool.keepAlive && typeof aqlTool.load === "function",
    "aql-sampling tool should be registered as ready with lazy loader"
  );

  let verifiedCells = 0;
  for (const standard of ["gbt2828", "ansi_z14"] as const) {
    for (const severity of ["normal", "tightened", "reduced"] as const) {
      for (const code of PRIMARY_CODE_LETTERS) {
        for (const aql of STANDARD_AQL_VALUES) {
          const res = resolveSamplingPlan({
            standard,
            lotSize: null,
            level: "II",
            severity,
            aql,
            directCodeLetter: code,
          });
          assert.ok(res.sampleSize >= 2, `Invalid sample size for ${standard}/${severity}/${code}/${aql}`);
          assert.ok(res.ac >= 0 && res.re > res.ac, `Invalid Ac/Re for ${standard}/${severity}/${code}/${aql}`);
          if (standard === "gbt2828" || severity !== "reduced") {
            assert.equal(
              res.re,
              res.ac + 1,
              `Expected Re = Ac + 1 for ${standard}/${severity}/${code}/${aql}`
            );
          }
          verifiedCells += 1;
        }
      }
    }
  }
  assert.equal(verifiedCells, 2 * 3 * 16 * 26, "All 2,496 master table lookups must succeed");

  // 8. Golden textbook spot checks (GB/T 2828.1-2012 & ANSI/ASQ Z1.4)
  // Lot 2000, Level II -> Code K
  const kNorm10 = resolveSamplingPlan({ standard: "gbt2828", lotSize: 2000, level: "II", severity: "normal", aql: 1.0 });
  assert.equal(kNorm10.originalCode, "K");
  assert.equal(kNorm10.effectiveCode, "K");
  assert.equal(kNorm10.sampleSize, 125);
  assert.equal(kNorm10.ac, 3);
  assert.equal(kNorm10.re, 4);

  // Arrow up (K, AQL 0.15 -> J, n=80, 0/1) & Arrow down (K, AQL 0.25 -> L, n=200, 1/2)
  const kNorm015 = resolveSamplingPlan({ standard: "gbt2828", lotSize: 2000, level: "II", severity: "normal", aql: 0.15 });
  assert.equal(kNorm015.effectiveCode, "J");
  assert.equal(kNorm015.arrowFollowed, "up");
  assert.equal(kNorm015.sampleSize, 80);
  assert.equal(kNorm015.ac, 0);
  assert.equal(kNorm015.re, 1);

  const kNorm025 = resolveSamplingPlan({ standard: "gbt2828", lotSize: 2000, level: "II", severity: "normal", aql: 0.25 });
  assert.equal(kNorm025.effectiveCode, "L");
  assert.equal(kNorm025.arrowFollowed, "down");
  assert.equal(kNorm025.sampleSize, 200);
  assert.equal(kNorm025.ac, 1);
  assert.equal(kNorm025.re, 2);

  // Tightened Code K, AQL 4.0 -> 8/9; Code R, AQL 0.025 -> S (n=3150, 1/2)
  const kTight40 = resolveSamplingPlan({ standard: "gbt2828", lotSize: 2000, level: "II", severity: "tightened", aql: 4.0 });
  assert.equal(kTight40.sampleSize, 125);
  assert.equal(kTight40.ac, 8);
  assert.equal(kTight40.re, 9);

  const rTight0025 = resolveSamplingPlan({ standard: "gbt2828", lotSize: 600000, level: "III", severity: "tightened", aql: 0.025 });
  assert.equal(rTight0025.originalCode, "R");
  assert.equal(rTight0025.effectiveCode, "S");
  assert.equal(rTight0025.sampleSize, 3150);
  assert.equal(rTight0025.ac, 1);
  assert.equal(rTight0025.re, 2);

  // Reduced comparison: GB/T 2828.1-2012 (gap-free) vs ANSI Z1.4 (gap 1/4) at K, AQL 1.0
  const kRedGbt = resolveSamplingPlan({ standard: "gbt2828", lotSize: 2000, level: "II", severity: "reduced", aql: 1.0 });
  assert.equal(kRedGbt.sampleSize, 50);
  assert.equal(kRedGbt.ac, 2);
  assert.equal(kRedGbt.re, 3);
  assert.equal(kRedGbt.hasReducedGap, false);

  const kRedAnsi = resolveSamplingPlan({ standard: "ansi_z14", lotSize: 2000, level: "II", severity: "reduced", aql: 1.0 });
  assert.equal(kRedAnsi.sampleSize, 50);
  assert.equal(kRedAnsi.ac, 1);
  assert.equal(kRedAnsi.re, 4);
  assert.equal(kRedAnsi.hasReducedGap, true);
  assert.equal(evaluateDefectCount(kRedAnsi, 1), "accept");
  assert.equal(evaluateDefectCount(kRedAnsi, 2), "accept_revert_normal");
  assert.equal(evaluateDefectCount(kRedAnsi, 3), "accept_revert_normal");
  assert.equal(evaluateDefectCount(kRedAnsi, 4), "reject");

  // 100% full inspection cap when tableSampleSize >= lotSize
  const capped = resolveSamplingPlan({ standard: "gbt2828", lotSize: 10, level: "II", severity: "normal", aql: 0.65 });
  assert.equal(capped.tableSampleSize, 20);
  assert.equal(capped.sampleSize, 10);
  assert.equal(capped.isFullInspection, true);
  assert.equal(capped.ac, 0);
  assert.equal(capped.re, 1);

  // Multi-class lot evaluation with mixed sample sizes (Lot=500, Level II -> H=50, MAJ=0.65 -> J=80)
  const defaultClasses = createDefaultDefectClasses();
  const multi = evaluateMultiClassLot({
    standard: "gbt2828",
    lotSize: 500,
    level: "II",
    severity: "normal",
    classes: defaultClasses,
  });
  assert.equal(multi.recommendedTotalSample, 80);
  assert.equal(multi.hasMixedSampleSizes, true);
  assert.equal(multi.overallVerdict, "accept");

  // 9. OC Curve statistics & Switching Rules state machine
  assert.equal(binomialCdf(125, 3, 0), 1);
  assert.equal(binomialCdf(125, 3, 1), 0);
  const sevSet = compareAllSeverities({ standard: "gbt2828", lotSize: 2000, level: "II", aql: 1.0 });
  const paRed = computeAcceptanceProbability(sevSet.reduced, 1.0);
  const paNorm = computeAcceptanceProbability(sevSet.normal, 1.0);
  const paTight = computeAcceptanceProbability(sevSet.tightened, 1.0);
  assert.ok(paRed > paNorm && paNorm > paTight, "Reduced Pa > Normal Pa > Tightened Pa at AQL");

  const oc = computeOcAnalytics(sevSet.normal);
  assert.ok(oc.paAtAql > 0.95 && oc.paAtAql < 0.98, `Unexpected Pa at AQL: ${oc.paAtAql}`);
  assert.ok(oc.lq10Percent > oc.iqlPercent && oc.iqlPercent > 1.0);
  assert.ok(oc.aoqlPercent > 0);

  // Switching tracker: Normal -> Tightened (2/5 rejects) -> Normal (5 accepts) -> Reduced (30 pts)
  let sw = createInitialSwitchingTracker("gbt2828", "normal");
  sw = recordSwitchingLot(sw, "reject", 3);
  sw = recordSwitchingLot(sw, "accept", 3);
  sw = recordSwitchingLot(sw, "reject", 3);
  assert.equal(sw.currentState, "tightened");
  for (let i = 0; i < 5; i++) sw = recordSwitchingLot(sw, "accept", 2);
  assert.equal(sw.currentState, "normal");
  for (let i = 0; i < 10; i++) sw = recordSwitchingLot(sw, "accept_strict", 3);
  assert.equal(sw.currentState, "reduced");

  // 10. Summary text & ExcelJS export
  const summaryText = buildInspectionSummaryText({
    standard: "gbt2828",
    lotSize: 500,
    level: "II",
    severity: "normal",
    meta: { partName: "壳体", lotNo: "LOT-01", supplier: "A厂", stage: "IQC", inspector: "张工", notes: "" },
    summary: multi,
  });
  assert.ok(summaryText.includes("综合判定结论：允收 (ACCEPT)"));

  const xlsxBlob = await buildAqlExcelBlob([
    {
      id: "test-1",
      createdAt: "2026-11-28 14:20",
      standard: "gbt2828",
      lotSize: 500,
      level: "II",
      severity: "normal",
      meta: { partName: "壳体", lotNo: "LOT-01", supplier: "A厂", stage: "IQC", inspector: "张工", notes: "" },
      classes: multi.evaluations.map((e) => ({
        id: e.config.id,
        label: e.config.label,
        aql: e.config.aql,
        effectiveCode: e.plan.effectiveCode,
        sampleSize: e.plan.sampleSize,
        ac: e.plan.ac,
        re: e.plan.re,
        defectsFound: e.config.defectsFound,
        verdict: e.verdict,
      })),
      recommendedTotalSample: multi.recommendedTotalSample,
      overallVerdict: multi.overallVerdict,
    },
  ]);
  assert.ok(xlsxBlob.size > 2000, "Generated AQL Excel workbook should be non-empty");
  console.log("✅ AQL Sampling Calculator (2,496-cell matrix, OC stats, switching rules & Excel export) passed");

  // 11. CPK / SPC Process Capability Analysis registry & AIAG constants audit
  const spcTool = getWorkbenchToolById("spc-cpk");
  assert.ok(
    spcTool && spcTool.status === "ready" && spcTool.keepAlive && typeof spcTool.load === "function",
    "spc-cpk tool should be registered as ready with lazy loader"
  );

  // AIAG SPC textbook constant spot checks (n=2, 5, 10, 25)
  const c5 = getSubgroupConstants(5);
  assert.ok(Math.abs(c5.d2 - 2.3259) < 0.0005, `Expected d2(5)≈2.3259, got ${c5.d2}`);
  assert.ok(Math.abs(c5.A2 - 0.5768) < 0.0005, `Expected A2(5)≈0.5768, got ${c5.A2}`);
  assert.equal(c5.D3, 0, "Expected D3(5)=0");
  assert.ok(Math.abs(c5.D4 - 2.1145) < 0.001, `Expected D4(5)≈2.1145, got ${c5.D4}`);
  assert.ok(Math.abs(c5.c4 - 0.9400) < 0.0005, `Expected c4(5)≈0.9400, got ${c5.c4}`);
  assert.ok(Math.abs(c5.A3 - 1.4273) < 0.001, `Expected A3(5)≈1.4273, got ${c5.A3}`);
  assert.ok(Math.abs(c5.B4 - 2.089) < 0.002, `Expected B4(5)≈2.089, got ${c5.B4}`);

  const c10 = getSubgroupConstants(10);
  assert.ok(c10.D3 > 0.22 && c10.D3 < 0.23, `Expected D3(10)≈0.223, got ${c10.D3}`);
  assert.ok(Math.abs(IMR_CONSTANTS.E2 - 2.6587) < 0.002);
  assert.ok(Math.abs(computeC4(2) - 0.79788) < 0.0002);

  // Normal CDF & Acklam Inverse CDF accuracy roundtrip
  assert.ok(Math.abs(normalCdf(0) - 0.5) < 1e-7);
  assert.ok(Math.abs(normalCdf(1.959964) - 0.975) < 1e-5);
  for (const p of [0.001, 0.025, 0.1, 0.5, 0.9, 0.975, 0.999]) {
    const z = inverseNormalCdf(p);
    assert.ok(Math.abs(normalCdf(z) - p) < 1e-5, `Inverse CDF roundtrip failed for p=${p}`);
  }

  // 12. All 6 SPC engineering presets verification
  const presetResults = new Map(
    SPC_SCENE_PRESETS.map((preset) => [
      preset.id,
      runSpcAnalysis(preset.values, {
        spec: preset.spec,
        subgroupSize: preset.subgroupSize,
        chartMode: preset.chartMode,
        enabledRules: [1, 2, 3, 4, 5, 6, 7, 8],
      }),
    ])
  );

  // CNC shaft stable A+
  const cncRes = presetResults.get("cnc-shaft-stable")!;
  assert.equal(cncRes.valid, true);
  assert.equal(cncRes.effectiveChartType, "xbar_r");
  assert.equal(cncRes.subgroups.length, 25);
  assert.ok((cncRes.capability.cpk ?? 0) >= 1.5, `Expected CNC Cpk >= 1.5, got ${cncRes.capability.cpk}`);
  assert.equal(cncRes.normality.isNormal, true, "CNC shaft data should pass normality test");

  // Mold wall shifted: Cp high, Cpk pulled down by positive Ca shift
  const moldRes = presetResults.get("mold-wall-shifted")!;
  assert.equal(moldRes.valid, true);
  assert.ok((moldRes.capability.cp ?? 0) > 1.4, "Mold Cp should be high");
  assert.ok((moldRes.capability.cpk ?? 99) < 1.15, "Mold Cpk should be reduced by centering shift");
  assert.ok((moldRes.capability.ca ?? 0) > 0.3, "Mold Ca should show positive upper shift");
  assert.ok(
    moldRes.diagnostics.some((d) => d.id === "centering-shift"),
    "Diagnostics should flag centering shift opportunity"
  );

  // Tool wear drift: I-MR out of control (triggers Nelson rules)
  const wearRes = presetResults.get("tool-wear-drift")!;
  assert.equal(wearRes.valid, true);
  assert.equal(wearRes.effectiveChartType, "imr");
  assert.equal(wearRes.isInControl, false, "Tool wear drift should trigger SPC violations");
  assert.ok(
    wearRes.violations.some((v) => v.ruleId === 1 || v.ruleId === 2 || v.ruleId === 3),
    "Tool wear should trigger R1/R2/R3"
  );

  // Dual cavity bimodal: fails Anderson-Darling normality test
  const bimodalRes = presetResults.get("dual-cavity-bimodal")!;
  assert.equal(bimodalRes.valid, true);
  assert.equal(bimodalRes.normality.isNormal, false, "Bimodal data must fail Anderson-Darling normality");
  assert.ok(bimodalRes.normality.pValue < 0.01, `Expected bimodal p < 0.01, got ${bimodalRes.normality.pValue}`);

  // Unilateral upper-only & lower-only specs
  const flatRes = presetResults.get("flatness-upper-only")!;
  assert.equal(flatRes.valid, true);
  assert.equal(flatRes.capability.cp, null);
  assert.equal(flatRes.capability.cpl, null);
  assert.equal(flatRes.capability.cpk, flatRes.capability.cpu);

  const pullRes = presetResults.get("pull-force-lower-only")!;
  assert.equal(pullRes.valid, true);
  assert.equal(pullRes.capability.cp, null);
  assert.equal(pullRes.capability.cpu, null);
  assert.equal(pullRes.capability.cpk, pullRes.capability.cpl);

  // 13. Nelson 8 Rules deterministic unit verification
  const stdLim = { cl: 0, ucl: 3, lcl: -3, sigma: 1 };
  const dummySec = { cl: 1, ucl: 3, lcl: 0, sigma: 0.6 };
  const r1Hits = detectNelsonViolations({
    primarySeries: [0, 0.2, -0.1, 3.4, 0.1],
    primaryLimits: stdLim,
    secondarySeries: [null, 0.5, 0.5, 0.5, 0.5],
    secondaryLimits: dummySec,
    enabledRules: [1],
  });
  assert.equal(r1Hits.length, 1);
  assert.equal(r1Hits[0].ruleId, 1);
  assert.equal(r1Hits[0].triggerIndex, 3);

  const r2Hits = detectNelsonViolations({
    primarySeries: [-0.2, 0.3, 0.4, 0.5, 0.2, 0.6, 0.3, 0.7, 0.5, 0.4],
    primaryLimits: stdLim,
    secondarySeries: new Array(10).fill(0.5),
    secondaryLimits: dummySec,
    enabledRules: [2],
  });
  assert.equal(r2Hits.length, 1);
  assert.equal(r2Hits[0].ruleId, 2);

  const r3Hits = detectNelsonViolations({
    primarySeries: [0, -1.0, -0.5, 0.0, 0.5, 1.0, 1.5, 0.2],
    primaryLimits: stdLim,
    secondarySeries: new Array(8).fill(0.5),
    secondaryLimits: dummySec,
    enabledRules: [3],
  });
  assert.equal(r3Hits.length, 1);
  assert.equal(r3Hits[0].ruleId, 3);

  const r4Series = Array.from({ length: 14 }, (_, i) => (i % 2 === 0 ? -0.5 : 0.5));
  const r4Hits = detectNelsonViolations({
    primarySeries: r4Series,
    primaryLimits: stdLim,
    secondarySeries: new Array(14).fill(0.5),
    secondaryLimits: dummySec,
    enabledRules: [4],
  });
  assert.equal(r4Hits.length, 1);
  assert.equal(r4Hits[0].ruleId, 4);

  const r5Hits = detectNelsonViolations({
    primarySeries: [0, 2.2, 0.4, 2.3, 0],
    primaryLimits: stdLim,
    secondarySeries: new Array(5).fill(0.5),
    secondaryLimits: dummySec,
    enabledRules: [5],
  });
  assert.equal(r5Hits.length, 1);
  assert.equal(r5Hits[0].ruleId, 5);

  const r7Hits = detectNelsonViolations({
    primarySeries: new Array(15).fill(0.2),
    primaryLimits: stdLim,
    secondarySeries: new Array(15).fill(0.5),
    secondaryLimits: dummySec,
    enabledRules: [7],
  });
  assert.equal(r7Hits.length, 1);
  assert.equal(r7Hits[0].ruleId, 7);

  const r8Hits = detectNelsonViolations({
    primarySeries: [1.5, -1.5, 1.4, -1.6, 1.3, -1.4, 1.6, -1.3],
    primaryLimits: stdLim,
    secondarySeries: new Array(8).fill(0.5),
    secondaryLimits: dummySec,
    enabledRules: [8],
  });
  assert.equal(r8Hits.length, 1);
  assert.equal(r8Hits[0].ruleId, 8);

  // Anderson-Darling normality check on clean quantiles vs extreme bimodal
  const normalSample = Array.from({ length: 40 }, (_, i) =>
    inverseNormalCdf((i + 0.5) / 40)
  );
  const adNormal = computeNormalityTest(normalSample, 0, 1);
  assert.equal(adNormal.isNormal, true);
  assert.ok(adNormal.pValue > 0.5);

  // 14. Smart text parser, Excel 3-sheet export & Excel re-import roundtrip
  const pasted = `X1\tX2\tX3\tX4\tX5\n20.01\t20.02\t19.99\t20.00\t20.01\n19.98\t20.01\t20.02\t20.00\t19.99`;
  const parsed = parseRawMeasurements(pasted);
  assert.equal(parsed.values.length, 10);
  assert.equal(parsed.detectedSubgroupSize, 5);
  assert.equal(parsed.skippedTokens, 5);

  const spcSummary = buildSpcSummaryText(cncRes, SPC_SCENE_PRESETS[0].meta);
  assert.ok(spcSummary.includes("CPK / SPC 过程能力分析报告"));
  assert.ok(spcSummary.includes("Cpk ="));

  const spcXlsxBlob = await buildSpcExcelBlob(cncRes, SPC_SCENE_PRESETS[0].meta);
  assert.ok(spcXlsxBlob.size > 4000, "Generated 3-sheet SPC Excel workbook should be non-empty");

  const spcXlsxBuf = new Uint8Array(await spcXlsxBlob.arrayBuffer());
  const reimported = await parseExcelArrayBuffer("roundtrip.xlsx", spcXlsxBuf);
  assert.ok(
    reimported.columns.some((c) => c.values.length === cncRes.count),
    "Re-importing exported SPC Excel workbook should recover raw measurements column"
  );
  console.log("✅ CPK / SPC Process Capability (AIAG constants, 6 presets, Nelson 8 rules, AD normality & 3-sheet Excel roundtrip) passed");

  // 15. ISO 2768 & ISO 286 Tolerance / Fits Quick Reference audit
  const isoTool = getWorkbenchToolById("iso-tolerance");
  assert.ok(
    isoTool && isoTool.status === "ready" && isoTool.keepAlive && typeof isoTool.load === "function",
    "iso-tolerance tool should be registered as ready with lazy loader"
  );

  // ISO 2768-1 Linear, Chamfer & Angular golden checks
  const lin25m = lookupIso2768Linear(25, "m", "linear");
  assert.equal(lin25m.toleranceMm, 0.2);
  assert.equal(lin25m.lowerLimitMm, 24.8);
  assert.equal(lin25m.upperLimitMm, 25.2);
  assert.equal(lookupIso2768Linear(2, "v", "linear").toleranceMm, null, "ISO 2768-1 v is undefined for 0.5..3 mm");
  assert.equal(lookupIso2768Linear(2500, "f", "linear").toleranceMm, null, "ISO 2768-1 f is undefined for >2000..4000 mm");
  assert.equal(lookupIso2768Linear(0.3, "m", "linear").toleranceMm, null, "<0.5 mm must not match general table");
  assert.equal(lookupIso2768Linear(5, "c", "chamfer").toleranceMm, 1.0);
  assert.equal(lookupIso2768Linear(8, "m", "chamfer").toleranceMm, 1.0);

  const ang45 = lookupIso2768Angular(45, 30, "m");
  assert.equal(ang45.toleranceArcMin, 30);
  assert.equal(ang45.toleranceDms, "±0°30'");
  assert.equal(ang45.toleranceDeg, 0.5);
  assert.ok(ang45.chordDeviationMm > 0.25 && ang45.chordDeviationMm < 0.27);

  // ISO 2768-2 GD&T & derived circularity / parallelism caps
  const geom150K = lookupIso2768Geom(150, "K", "m");
  assert.equal(geom150K.straightnessFlatness.valueMm, 0.4);
  assert.equal(geom150K.perpendicularity.valueMm, 0.6);
  assert.equal(geom150K.symmetry.valueMm, 0.6);
  assert.equal(geom150K.runout.valueMm, 0.2);
  assert.equal(geom150K.derivedCircularityMaxMm, 0.2, "Circularity capped by circular runout 0.2 mm");
  assert.equal(geom150K.derivedParallelismMaxMm, 1.0, "Parallelism = max(size band 1.0, flatness 0.4)");

  // ISO 286-1 IT grade checks (0..500 & >500..3150 mm)
  assert.equal(getItMicrons(25, "6"), 13);
  assert.equal(getItMicrons(25, "7"), 21);
  assert.equal(getItMicrons(50, "7"), 25);
  assert.equal(getItMicrons(600, "7"), 70);
  assert.equal(getItMicrons(600, "5"), null, "IT5 is not defined above 500 mm in ISO 286-1 Table 1");

  // ISO 286-2 Golden fit checks & Hole-basis <-> Shaft-basis mathematical equivalence (Delta rule proof!)
  const fit25g6 = resolveIso286Fit({ nominalMm: 25, holeLetter: "H", holeGrade: "7", shaftLetter: "g", shaftGrade: "6" });
  assert.equal(fit25g6.valid, true);
  assert.equal(fit25g6.fitNature, "clearance");
  assert.equal(fit25g6.hole.upperDevMicrons, 21);
  assert.equal(fit25g6.hole.lowerDevMicrons, 0);
  assert.equal(fit25g6.shaft.upperDevMicrons, -7);
  assert.equal(fit25g6.shaft.lowerDevMicrons, -20);
  assert.equal(fit25g6.minClearanceMicrons, 7);
  assert.equal(fit25g6.maxClearanceMicrons, 41);

  // H7/k6 vs K7/h6 exact equivalence at Ø25
  const h7k6 = resolveIso286Fit({ nominalMm: 25, holeLetter: "H", holeGrade: "7", shaftLetter: "k", shaftGrade: "6" });
  const k7h6 = resolveIso286Fit({ nominalMm: 25, holeLetter: "K", holeGrade: "7", shaftLetter: "h", shaftGrade: "6" });
  assert.equal(h7k6.fitNature, "transition");
  assert.equal(k7h6.hole.upperDevMicrons, 6);
  assert.equal(k7h6.hole.lowerDevMicrons, -15);
  assert.equal(h7k6.maxClearanceMicrons, k7h6.maxClearanceMicrons);
  assert.equal(h7k6.minClearanceMicrons, k7h6.minClearanceMicrons);

  // H7/m6 vs M7/h6 exact equivalence at Ø25
  const h7m6 = resolveIso286Fit({ nominalMm: 25, holeLetter: "H", holeGrade: "7", shaftLetter: "m", shaftGrade: "6" });
  const m7h6 = resolveIso286Fit({ nominalMm: 25, holeLetter: "M", holeGrade: "7", shaftLetter: "h", shaftGrade: "6" });
  assert.equal(m7h6.hole.upperDevMicrons, 0);
  assert.equal(m7h6.hole.lowerDevMicrons, -21);
  assert.equal(h7m6.maxClearanceMicrons, m7h6.maxClearanceMicrons);
  assert.equal(h7m6.minClearanceMicrons, m7h6.minClearanceMicrons);

  // H7/j6 vs J7/h6 exact equivalence at Ø25
  const h7j6 = resolveIso286Fit({ nominalMm: 25, holeLetter: "H", holeGrade: "7", shaftLetter: "j", shaftGrade: "6" });
  const j7h6 = resolveIso286Fit({ nominalMm: 25, holeLetter: "J", holeGrade: "7", shaftLetter: "h", shaftGrade: "6" });
  assert.equal(h7j6.maxClearanceMicrons, j7h6.maxClearanceMicrons);
  assert.equal(h7j6.minClearanceMicrons, j7h6.minClearanceMicrons);

  // H7/p6 vs P7/h6 exact interference equivalence at Ø40
  const h7p6 = resolveIso286Fit({ nominalMm: 40, holeLetter: "H", holeGrade: "7", shaftLetter: "p", shaftGrade: "6" });
  const p7h6 = resolveIso286Fit({ nominalMm: 40, holeLetter: "P", holeGrade: "7", shaftLetter: "h", shaftGrade: "6" });
  assert.equal(h7p6.fitNature, "interference");
  assert.equal(h7p6.minInterferenceMicrons, 1);
  assert.equal(h7p6.maxInterferenceMicrons, 42);
  assert.equal(p7h6.minInterferenceMicrons, 1);
  assert.equal(p7h6.maxInterferenceMicrons, 42);
  assert.ok(h7p6.shrinkFitThermal && h7p6.shrinkFitThermal.steelMaxDeltaC > 0);

  // ISO 286-1 special rules: js7 half-micron, M6 at 250-315, N9 > 3 vs <= 3, large >500 mm, invalid range guards
  const js7_25 = resolveIso286Zone({ nominalMm: 25, featureType: "shaft", letter: "js", grade: "7" });
  assert.equal(js7_25.upperDevMicrons, 10.5);
  assert.equal(js7_25.lowerDevMicrons, -10.5);

  const m6_280 = resolveIso286Zone({ nominalMm: 280, featureType: "hole", letter: "M", grade: "6" });
  assert.equal(m6_280.upperDevMicrons, -9);
  assert.equal(m6_280.lowerDevMicrons, -41);

  const n9_25 = resolveIso286Zone({ nominalMm: 25, featureType: "hole", letter: "N", grade: "9" });
  assert.equal(n9_25.upperDevMicrons, 0);
  assert.equal(n9_25.lowerDevMicrons, -52);

  const n9_2 = resolveIso286Zone({ nominalMm: 2, featureType: "hole", letter: "N", grade: "9" });
  assert.equal(n9_2.upperDevMicrons, -4);
  assert.equal(n9_2.lowerDevMicrons, -29);

  const fit600 = resolveIso286Fit({ nominalMm: 600, holeLetter: "H", holeGrade: "7", shaftLetter: "g", shaftGrade: "6" });
  assert.equal(fit600.valid, true);
  assert.equal(fit600.hole.upperDevMicrons, 70);
  assert.equal(fit600.shaft.upperDevMicrons, -22);
  assert.equal(fit600.shaft.lowerDevMicrons, -66);

  assert.equal(resolveIso286Zone({ nominalMm: 20, featureType: "shaft", letter: "t", grade: "6" }).valid, false);
  assert.equal(resolveIso286Zone({ nominalMm: 15, featureType: "shaft", letter: "cd", grade: "7" }).valid, false);
  assert.equal(resolveIso286Zone({ nominalMm: 25, featureType: "hole", letter: "J", grade: "5" }).valid, false);

  // Notation parser & reverse IT grade recommender
  const parsedNote = parseIso286Notation("Ø25 H7/g6");
  assert.ok(parsedNote && parsedNote.nominalMm === 25 && parsedNote.hole?.letter === "H" && parsedNote.shaft?.letter === "g");
  const revIt = recommendItGradesForTolerance(25, 0.03);
  assert.ok(revIt.length > 0 && (revIt[0].grade === "7" || revIt[0].grade === "8"));

  // Measurement evaluator (ok / warning / ng)
  assert.equal(evaluateMeasurement({ measured: 25.05, nominal: 25, lowerLimit: 24.8, upperLimit: 25.2 }).verdict, "ok");
  assert.equal(evaluateMeasurement({ measured: 25.18, nominal: 25, lowerLimit: 24.8, upperLimit: 25.2 }).verdict, "warning");
  assert.equal(evaluateMeasurement({ measured: 25.25, nominal: 25, lowerLimit: 24.8, upperLimit: 25.2 }).verdict, "ng");

  // Batch checksheet presets, text summaries & Excel export
  for (const preset of CHECKSHEET_SCENE_PRESETS) {
    const resolved = preset.items.map((it) => resolveChecksheetItem(it));
    assert.ok(resolved.every((r) => r.error === null), `Preset ${preset.id} should resolve cleanly`);
    const sum = summarizeChecksheet(resolved);
    assert.equal(sum.overallVerdict, "PASS", `Preset ${preset.id} should pass`);
  }

  const firstRows = CHECKSHEET_SCENE_PRESETS[0].items.map((it) => resolveChecksheetItem(it));
  assert.ok(buildIso2768SummaryText({ linearClass: "m", geomClass: "K", linearEval: lin25m, geomEval: geom150K }).includes("ISO 2768-mK"));
  assert.ok(buildFitSummaryText({ fit: fit25g6 }).includes("H7/g6"));
  assert.ok(buildChecksheetSummaryText(firstRows, CHECKSHEET_SCENE_PRESETS[0].meta).includes("尺寸公差检核报告"));

  const tolXlsxBlob = await buildChecksheetExcelBlob(firstRows, CHECKSHEET_SCENE_PRESETS[0].meta, fit25g6);
  assert.ok(tolXlsxBlob.size > 3000, "Generated tolerance checksheet Excel should be non-empty");
  const histXlsxBlob = await buildToleranceHistoryExcelBlob([
    {
      id: "hist-1",
      createdAt: "2026-11-28 15:00",
      title: CHECKSHEET_SCENE_PRESETS[0].meta.partName,
      kind: "checksheet",
      meta: CHECKSHEET_SCENE_PRESETS[0].meta,
      items: CHECKSHEET_SCENE_PRESETS[0].items,
      okCount: 6,
      warningCount: 1,
      ngCount: 0,
      pendingCount: 0,
      overallVerdict: "PASS",
    },
  ]);
  assert.ok(histXlsxBlob.size > 3000, "Generated tolerance history Excel should be non-empty");
  console.log("✅ ISO 2768 & ISO 286 Tolerance / Fits (2768-1/2, 286-1/2 Δ-rule equivalence, IT matrix, presets & Excel export) passed");

  // 8. PDF Balloon Phase 1: Tolerance rules, dimension parsing, vector clustering, renumbering, metadata roundtrip & CMM Excel export
  const newStd = resolveActiveToleranceStandard(BUILTIN_TOLERANCE_STANDARDS, DEFAULT_STANDARD_ID);
  const oldStd = resolveActiveToleranceStandard(BUILTIN_TOLERANCE_STANDARDS, LEGACY_STANDARD_ID);

  // Default table boundaries (Image 1)
  assert.deepEqual(lookupTolerance(0.7, newStd), { tolPlus: 0.1, tolMinus: 0.1 });
  assert.deepEqual(lookupTolerance(6, newStd), { tolPlus: 0.2, tolMinus: 0.2 });
  assert.deepEqual(lookupTolerance(34.5, newStd), { tolPlus: 0.25, tolMinus: 0.25 });
  assert.deepEqual(lookupTolerance(158, newStd), { tolPlus: 0.3, tolMinus: 0.3 });
  assert.deepEqual(lookupTolerance(426.5, newStd), { tolPlus: 0.5, tolMinus: 0.5 });
  assert.deepEqual(lookupTolerance(1190.1, newStd), { tolPlus: 0.8, tolMinus: 0.8 });
  assert.deepEqual(lookupTolerance(34.5, oldStd), { tolPlus: 0.3, tolMinus: 0.3 });
  assert.deepEqual(lookupTolerance(158, oldStd), { tolPlus: 0.5, tolMinus: 0.5 });

  // Dimension parser rules
  const p1 = parseDimensionText("[3]1190.1±1.5", newStd);
  assert.ok(p1 && p1.dimension.nominal === 1190.1 && p1.dimension.tolPlus === 1.5 && p1.dimension.tolMinus === 1.5 && p1.dimension.sourceKind === "explicit");
  assert.equal(p1.dimension.prefixTag, "[3]");
  assert.equal(p1.bodyStartIndex, 3); // [3] excluded from highlight box!

  const p2 = parseDimensionText("[3]1122.2±0.85满足尺寸/检具/对手件互配均可", newStd);
  assert.ok(p2 && p2.dimension.nominal === 1122.2 && p2.dimension.tolPlus === 0.85 && p2.dimension.tolMinus === 0.85 && p2.dimension.sourceKind === "explicit");

  const p3 = parseDimensionText("[3]0.7 +0.3 -0", newStd);
  assert.ok(p3 && p3.dimension.nominal === 0.7 && p3.dimension.tolPlus === 0.3 && p3.dimension.tolMinus === 0 && p3.dimension.sourceKind === "explicit");

  const p4 = parseDimensionText("▽426.50 +1 -2.5", newStd);
  assert.ok(p4 && p4.dimension.nominal === 426.5 && p4.dimension.tolPlus === 1 && p4.dimension.tolMinus === 2.5 && p4.dimension.sourceKind === "explicit");

  const p5 = parseDimensionText("⏥ 3.5", newStd);
  assert.ok(p5 && p5.dimension.nominal === 3.5 && p5.dimension.tolPlus === 0 && p5.dimension.tolMinus === 3.5 && p5.dimension.sourceKind === "gdt");

  const p6 = parseDimensionText("16*Ø26", newStd);
  assert.ok(p6 && p6.dimension.nominal === 26 && p6.dimension.tolPlus === 0.2 && p6.dimension.tolMinus === 0.2 && p6.dimension.sourceKind === "standard");

  const p7 = parseDimensionText("a 2*4-6.65", newStd);
  assert.ok(p7 && p7.dimension.nominal === 6.65 && p7.dimension.tolPlus === 0.2 && p7.dimension.tolMinus === 0.2);

  const p8 = parseDimensionText("2*34-5.65", newStd);
  assert.ok(p8 && p8.dimension.nominal === 5.65 && p8.dimension.tolPlus === 0.1 && p8.dimension.tolMinus === 0.1);

  const p9 = parseDimensionText("直径3", newStd);
  assert.ok(p9 && p9.dimension.nominal === 3 && p9.dimension.tolPlus === 0.1 && p9.dimension.tolMinus === 0.1);

  // Non-dimensions must be rejected
  assert.equal(parseDimensionText("2026/02/01", newStd), null);
  assert.equal(parseDimensionText("840013201-00", newStd), null);
  assert.equal(parseDimensionText("1:1", newStd), null);
  assert.equal(parseDimensionText("0≤d<6mm", newStd), null);
  assert.equal(parseDimensionText("2700V DC", newStd), null);

  // Recalculation only touches 'standard' items
  const stdDim = { ...p6.dimension };
  const stdRecalc = recalculateMarkerDimension(
    { ...parseDimensionText("50", newStd)!.dimension },
    oldStd,
  );
  assert.equal(stdRecalc.tolPlus, 0.3);
  assert.equal(recalculateMarkerDimension({ ...p1.dimension }, oldStd).tolPlus, 1.5);
  assert.equal(recalculateMarkerDimension({ ...p5.dimension }, oldStd).tolPlus, 0);
  assert.ok(formatDimensionSummary(p3.dimension).includes("0.7 +0.3/-0"));
  assert.ok(formatDimensionSummary(p5.dimension).includes("3.5 (0/-3.5)"));
  assert.ok(stdDim.nominal === 26);

  // Vector clustering: vertical [3]0.7 + stacked +0.3 / -0 & vector GD&T box around 3.5 & clipped [3]1190.1±1.5
  const mockSpans: VectorTextSpan[] = [
    // Horizontal "[3]1190.1±1.5"
    {
      str: "[3]1190.1±1.5",
      ox: 300, oy: 100, ux: 1, uy: 0, vx: 0, vy: -1,
      orientation: 0, advance: 80, fontHeight: 10,
      bbox: { x: 300, y: 90, width: 80, height: 11 },
    },
    // Vertical (270 deg, bottom-to-top) "[3]0.7" + stacked "+0.3" & "-0" (Image 2!)
    {
      str: "[3]0.7",
      ox: 100, oy: 200, ux: 0, uy: -1, vx: -1, vy: 0,
      orientation: 270, advance: 30, fontHeight: 10,
      bbox: { x: 90, y: 170, width: 11, height: 30 },
    },
    {
      str: "+0.3",
      ox: 94, oy: 168, ux: 0, uy: -1, vx: -1, vy: 0,
      orientation: 270, advance: 16, fontHeight: 6,
      bbox: { x: 88, y: 152, width: 7, height: 16 },
    },
    {
      str: "-0",
      ox: 102, oy: 168, ux: 0, uy: -1, vx: -1, vy: 0,
      orientation: 270, advance: 10, fontHeight: 6,
      bbox: { x: 96, y: 158, width: 7, height: 10 },
    },
    // Vector GD&T frame containing "3.5" (symbol drawn as vector strokes)
    {
      str: "3.5",
      ox: 520, oy: 400, ux: 1, uy: 0, vx: 0, vy: -1,
      orientation: 0, advance: 16, fontHeight: 9,
      bbox: { x: 520, y: 391, width: 16, height: 10 },
    },
  ];
  const mockFrames = [{ x: 500, y: 387, width: 42, height: 18 }];
  const vecCands = buildVectorDimensionCandidates(1, 1000, 700, mockSpans, mockFrames, newStd);
  assert.equal(vecCands.length, 3, "Should extract all 3 vector candidates cleanly");
  const cand1190 = vecCands.find((c) => c.dimension.nominal === 1190.1)!;
  assert.ok(cand1190.highlightBbox.x > 312, "Highlight bbox should clip leading [3] prefix");
  const cand07 = vecCands.find((c) => c.dimension.nominal === 0.7)!;
  assert.ok(cand07 && cand07.dimension.tolPlus === 0.3 && cand07.dimension.tolMinus === 0 && cand07.dimension.sourceKind === "explicit");
  const cand35 = vecCands.find((c) => c.dimension.nominal === 3.5)!;
  assert.ok(cand35 && cand35.dimension.sourceKind === "gdt" && cand35.dimension.tolPlus === 0 && cand35.dimension.tolMinus === 3.5);
  assert.equal(findNearestDimensionCandidate(vecCands, 390, 95)?.dimension.nominal, 1190.1);

  const autoPlaced = buildAutoBalloonMarkers(vecCands, 1000, 700, DEFAULT_STYLE, 1, [], () => `auto-${Math.random()}`);
  assert.equal(autoPlaced.length, 3);
  assert.deepEqual(autoPlaced.map((m) => m.number), [1, 2, 3]);

  // Delete & auto-renumber checks
  const seqMarkers: Marker[] = [1, 2, 3, 4, 5, 6, 7].map((n) => ({
    ...DEFAULT_STYLE,
    id: `m-${n}`,
    page: 1,
    x: n * 30,
    y: 100,
    number: n,
  }));
  const afterDel5 = deleteAndRenumberMarkers(seqMarkers, new Set(["m-5"]), true);
  assert.deepEqual(afterDel5.items.map((m) => m.number), [1, 2, 3, 4, 5, 6]);
  assert.equal(afterDel5.nextNumber, 7);

  const afterDel2And5 = deleteAndRenumberMarkers(seqMarkers, new Set(["m-2", "m-5"]), true);
  assert.deepEqual(afterDel2And5.items.map((m) => m.number), [1, 2, 3, 4, 5]);
  assert.equal(afterDel2And5.nextNumber, 6);

  const afterNoRenumber = deleteAndRenumberMarkers(seqMarkers, new Set(["m-5"]), false);
  assert.deepEqual(afterNoRenumber.items.map((m) => m.number), [1, 2, 3, 4, 6, 7]);
  const reordered = renumberMarkersSequential(afterNoRenumber.items, 1);
  assert.deepEqual(reordered.items.map((m) => m.number), [1, 2, 3, 4, 5, 6]);

  // Editable PDF roundtrip WITH MarkerDimension metadata
  const dimPdfBytes = await writePdf(
    baseBytes,
    [
      {
        ...DEFAULT_STYLE,
        id: "dim-m-1",
        page: 1,
        x: 150,
        y: 200,
        number: 1,
        pdfX: 150,
        pdfY: 642,
        pdfScale: 1,
        rotation: 0,
        dimension: { ...p1.dimension, bbox: { x: 100, y: 190, width: 45, height: 12 } },
      },
    ],
    { editable: true, nextNumber: 2 },
  );
  const dimPdfRead = await readEditablePdf(dimPdfBytes);
  assert.equal(dimPdfRead.markers?.[0].dimension?.nominal, 1190.1);
  assert.equal(dimPdfRead.markers?.[0].dimension?.tolPlus, 1.5);
  assert.equal(dimPdfRead.markers?.[0].dimension?.bbox?.width, 45);

  // Verbatim CMM Excel export check (25 rows > 16 rows + new K/M:Q formulas, conditional formatting & embedded image)
  const excelTestMarkers: Marker[] = Array.from({ length: 25 }, (_, i) => ({
    ...DEFAULT_STYLE,
    id: `ex-${i + 1}`,
    page: 1,
    x: 50 + i * 10,
    y: 100,
    number: i + 1,
    dimension:
      i === 0
        ? { ...p3.dimension } // 0.7 +0.3/-0
        : i === 1
          ? { ...p5.dimension } // ⏥ 3.5 -> 3.5 / 0 / 3.5
          : { ...parseDimensionText(String(10 + i * 15), newStd)!.dimension },
  }));
  const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
  const cmmBytes = await buildCmmExcelBytes({
    markers: excelTestMarkers,
    standard: newStd,
    embeddedImages: [{ bytes: fakeJpeg, ext: "jpeg", width: 1200, height: 850, name: "demo_p1" }],
  });
  const { default: JSZip } = await import("jszip");
  const cmmZip = await JSZip.loadAsync(cmmBytes);
  const sheetXml = await cmmZip.file("xl/worksheets/sheet1.xml")!.async("string");
  const wbXml = await cmmZip.file("xl/workbook.xml")!.async("string");
  const sstXml = await cmmZip.file("xl/sharedStrings.xml")!.async("string");
  const stylesXml = await cmmZip.file("xl/styles.xml")!.async("string");
  const ctXml = await cmmZip.file("[Content_Types].xml")!.async("string");
  // Verify updated header M1 ("超差值 (+超上限 / -低于下限)"), signed excess number format, and clean workbook.xml
  assert.ok(sstXml.includes("超差值 (+超上限 / -低于下限)"), "Shared strings should include M1 out-of-tolerance header");
  assert.ok(sheetXml.includes('<c r="M1" s="31" t="s"><v>30</v></c>'), "Header M1 should reference shared string 30 with style 31");
  assert.ok(stylesXml.includes('numFmtId="178" formatCode="+0.0000_ ;-0.0000_ ;0.0000_ "'), "Styles should include signed 4-decimal excess format");
  assert.ok(wbXml.includes('fullCalcOnLoad="1"'), "Workbook should set fullCalcOnLoad=1");
  assert.ok(!wbXml.includes("#REF!"), "Workbook should not contain legacy #REF! definedName");
  assert.ok(wbXml.includes('name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">L!$A$2:$Q$29</definedName>'), "FilterDatabase should expand with data rows");
  // Verify exact row values for row 3 (0.7 +0.3 / 0) and row 4 (GD&T 3.5 / 0 / 3.5)
  assert.ok(sheetXml.includes('<c r="B3" s="22"><v>0.7</v></c><c r="C3" s="22"><v>0.3</v></c><c r="D3" s="22"><v>0</v></c>'));
  assert.ok(sheetXml.includes('<c r="B4" s="22"><v>3.5</v></c><c r="C4" s="22"><v>0</v></c><c r="D4" s="22"><v>3.5</v></c>'));
  // Verify updated K-column formula (all 5 measurements F:J with ROUND(...,6)) and M:Q out-of-tolerance formulas on expanded row 27
  assert.ok(!sheetXml.includes("#REF!"), "Sheet XML must not contain legacy #REF! formulas");
  assert.ok(
    sheetXml.includes(
      '<c r="K27" s="24" t="str"><f>IF(OR(COUNT(B27)=0,COUNT(F27:J27)=0),&quot;.&quot;,IF(OR(ROUND(MAX(F27:J27)-(B27+C27),6)&gt;0,ROUND(MIN(F27:J27)-(B27-D27),6)&lt;0),&quot;NG&quot;,&quot;OK&quot;))</f><v>.</v></c>',
    ),
    "Updated K formula must be preserved verbatim on expanded rows",
  );
  assert.ok(
    sheetXml.includes(
      '<c r="M27" s="29" t="str"><f>IF(COUNT($B27,F27)&lt;2,&quot;&quot;,IF(ROUND(F27-($B27+$C27),6)&gt;0,ROUND(F27-($B27+$C27),6),IF(ROUND(F27-($B27-$D27),6)&lt;0,ROUND(F27-($B27-$D27),6),&quot;&quot;)))</f><v></v></c>',
    ),
    "Updated M out-of-tolerance formula with style 29 must be emitted on expanded rows",
  );
  assert.ok(
    sheetXml.includes(
      '<c r="Q27" s="30" t="str"><f>IF(COUNT($B27,J27)&lt;2,&quot;&quot;,IF(ROUND(J27-($B27+$C27),6)&gt;0,ROUND(J27-($B27+$C27),6),IF(ROUND(J27-($B27-$D27),6)&lt;0,ROUND(J27-($B27-$D27),6),&quot;&quot;)))</f><v></v></c>',
    ),
    "Updated Q out-of-tolerance formula with style 30 must be emitted on expanded rows",
  );
  // Verify updated expression-based conditional formatting ranges
  assert.ok(
    sheetXml.includes(
      '<conditionalFormatting sqref="F3:J27"><cfRule type="expression" dxfId="0" priority="1"><formula>AND(ISNUMBER(F3),ISNUMBER($B3),OR(ROUND(F3-($B3+$C3),6)&gt;0,ROUND(F3-($B3-$D3),6)&lt;0))</formula></cfRule></conditionalFormatting>',
    ),
    "F3:J27 conditional formatting must match updated expression rule",
  );
  assert.ok(
    sheetXml.includes(
      '<conditionalFormatting sqref="M3:Q27"><cfRule type="expression" dxfId="0" priority="3" stopIfTrue="1"><formula>AND(ISNUMBER(M3),M3&lt;&gt;0)</formula></cfRule></conditionalFormatting>',
    ),
    "M3:Q27 conditional formatting must highlight non-zero out-of-tolerance values",
  );
  // Verify footer shifted cleanly below row 27 (to row 28..32)
  assert.ok(sheetXml.includes('<row r="28" s="2" customFormat="1" ht="17.25"><c r="A28" s="2" t="s"><v>26</v></c></row>'));
  assert.ok(sheetXml.includes('<row r="32" s="2" customFormat="1" ht="17.25"><c r="A32" s="2" t="s"><v>29</v></c></row>'));
  // Verify embedded drawing image wiring
  assert.ok(cmmZip.file("xl/media/image1.jpeg"), "Embedded JPEG should exist in xl/media");
  assert.ok(cmmZip.file("xl/drawings/drawing1.xml"), "Drawing XML should exist");
  assert.ok(sheetXml.includes('<drawing r:id="rId1"/>'), "Worksheet should reference drawing rId1");
  assert.ok(ctXml.includes('Extension="jpeg"') && ctXml.includes("/xl/drawings/drawing1.xml"));

  // 9. Regression tests for Images 1-3 + Phase 2 RapidOCR clustering & dedup
  // 9a. Exclusive 1-to-1 binding: #40 & #41 next to stacked 83.71 / 30 / 13.39 must NEVER share 83.71
  const stackedSpans: VectorTextSpan[] = [
    { str: "83.71", ox: 400, oy: 200, ux: 1, uy: 0, vx: 0, vy: -1, orientation: 0, advance: 28, fontHeight: 9, bbox: { x: 400, y: 191, width: 28, height: 10 } },
    { str: "30", ox: 404, oy: 212, ux: 1, uy: 0, vx: 0, vy: -1, orientation: 0, advance: 14, fontHeight: 9, bbox: { x: 404, y: 203, width: 14, height: 10 } },
    { str: "13.39", ox: 400, oy: 224, ux: 1, uy: 0, vx: 0, vy: -1, orientation: 0, advance: 28, fontHeight: 9, bbox: { x: 400, y: 215, width: 28, height: 10 } },
  ];
  const stackedCands = buildVectorDimensionCandidates(1, 1000, 700, stackedSpans, [], newStd);
  assert.equal(stackedCands.length, 3);
  const existing4041: Marker[] = [
    { ...DEFAULT_STYLE, id: "m40", page: 1, x: 434, y: 196, number: 40, size: 11, textSize: 5.5, borderWidth: 1 },
    { ...DEFAULT_STYLE, id: "m41", page: 1, x: 425, y: 207, number: 41, size: 11, textSize: 5.5, borderWidth: 1 },
    { ...DEFAULT_STYLE, id: "m42", page: 1, x: 435, y: 219, number: 42, size: 11, textSize: 5.5, borderWidth: 1 },
  ];
  const exclusiveMap = bindMarkersToCandidatesExclusive(existing4041, stackedCands, 54);
  assert.equal(exclusiveMap.get("m40")?.dimension.nominal, 83.71);
  assert.equal(exclusiveMap.get("m41")?.dimension.nominal, 30, "#41 must bind exclusively to 30, not steal 83.71");
  assert.equal(exclusiveMap.get("m42")?.dimension.nominal, 13.39);

  // 9b. Page 2 technical note mentioning "未注尺寸/未注公差" on the LEFT must NOT swallow bottom-middle dimensions
  const p2Spans: VectorTextSpan[] = [
    { str: "注塑隔离板技术要求：", ox: 40, oy: 360, ux: 1, uy: 0, vx: 0, vy: -1, orientation: 0, advance: 90, fontHeight: 9, bbox: { x: 40, y: 351, width: 90, height: 10 } },
    { str: "10.未注尺寸参考3D数模；未标注公差参考2D图纸中未注公差表；", ox: 40, oy: 490, ux: 1, uy: 0, vx: 0, vy: -1, orientation: 0, advance: 240, fontHeight: 9, bbox: { x: 40, y: 481, width: 240, height: 10 } },
    { str: "11.产品表面需要标明材质、料号及日期章，位置需书面确认；", ox: 40, oy: 510, ux: 1, uy: 0, vx: 0, vy: -1, orientation: 0, advance: 230, fontHeight: 9, bbox: { x: 40, y: 501, width: 230, height: 10 } },
    { str: "12. “▽”或[3]表示产品重要特性，“▼”或[1]表示产品关键特性。", ox: 40, oy: 530, ux: 1, uy: 0, vx: 0, vy: -1, orientation: 0, advance: 240, fontHeight: 9, bbox: { x: 40, y: 521, width: 240, height: 10 } },
    // Actual bottom-right title block headers
    { str: "未注尺寸", ox: 580, oy: 650, ux: 1, uy: 0, vx: 0, vy: -1, orientation: 0, advance: 36, fontHeight: 9, bbox: { x: 580, y: 641, width: 36, height: 10 } },
    { str: "未注公差", ox: 660, oy: 650, ux: 1, uy: 0, vx: 0, vy: -1, orientation: 0, advance: 36, fontHeight: 9, bbox: { x: 660, y: 641, width: 36, height: 10 } },
    { str: "零件名称/NAME", ox: 900, oy: 650, ux: 1, uy: 0, vx: 0, vy: -1, orientation: 0, advance: 60, fontHeight: 9, bbox: { x: 900, y: 641, width: 60, height: 10 } },
    // Bottom-middle drawing dimensions (Image 3 red ? area!)
    { str: "114.56", ox: 440, oy: 520, ux: 1, uy: 0, vx: 0, vy: -1, orientation: 0, advance: 28, fontHeight: 8, bbox: { x: 440, y: 512, width: 28, height: 9 } },
    { str: "596.72", ox: 560, oy: 565, ux: 1, uy: 0, vx: 0, vy: -1, orientation: 0, advance: 28, fontHeight: 8, bbox: { x: 560, y: 557, width: 28, height: 9 } },
    { str: "1087.05", ox: 690, oy: 628, ux: 1, uy: 0, vx: 0, vy: -1, orientation: 0, advance: 32, fontHeight: 8, bbox: { x: 690, y: 620, width: 32, height: 9 } },
  ];
  const p2Cands = buildVectorDimensionCandidates(2, 1190, 842, p2Spans, [], newStd);
  const p2AutoVals = p2Cands.filter((c) => !c.excludedFromAuto).map((c) => c.dimension.nominal);
  assert.ok(p2AutoVals.includes(114.56) && p2AutoVals.includes(596.72) && p2AutoVals.includes(1087.05), "Bottom-middle Page 2 dimensions must not be masked out by left-side technical notes");

  // 9c. Dense auto-balloon layout separation
  const denseCands = buildVectorDimensionCandidates(
    2,
    1190,
    842,
    [460.6, 517.54, 534.04, 559.3, 692.25, 823.85].map((val, i) => ({
      str: String(val),
      ox: 500 + i * 16,
      oy: 260 + i * 11,
      ux: 1, uy: 0, vx: 0, vy: -1,
      orientation: 0 as const,
      advance: 28,
      fontHeight: 8,
      bbox: { x: 500 + i * 16, y: 252 + i * 11, width: 28, height: 9 },
    })),
    [],
    newStd,
  );
  const densePlaced = buildAutoBalloonMarkers(denseCands, 1190, 842, DEFAULT_STYLE, 1, [], () => `d-${Math.random()}`);
  for (let i = 0; i < densePlaced.length; i++) {
    for (let j = i + 1; j < densePlaced.length; j++) {
      const dist = Math.hypot(densePlaced[i].x - densePlaced[j].x, densePlaced[i].y - densePlaced[j].y);
      assert.ok(dist >= densePlaced[i].size * 0.9, `Auto-placed balloons should not crowd/overlap (got dist=${dist.toFixed(1)}, size=${densePlaced[i].size})`);
    }
  }

  // 9d. Phase 2 OCR box dedup + half-attached vertical tolerance clustering
  const deduped = deduplicateOcrBoxes([
    { text: "460.45", bbox: { x: 100, y: 100, width: 40, height: 12 }, confidence: 0.98 },
    { text: "460.45", bbox: { x: 101, y: 100, width: 39, height: 12 }, confidence: 0.85 },
    { text: "311.96", bbox: { x: 200, y: 100, width: 40, height: 12 }, confidence: 0.96 },
  ]);
  assert.equal(deduped.length, 2);
  const ocrVertSpans = ocrBoxesToTextSpans([
    { text: "[3]0.7-0", bbox: { x: 20, y: 60, width: 16, height: 48 }, angleDeg: 270 },
    { text: "+0.3", bbox: { x: 10, y: 40, width: 10, height: 24 }, angleDeg: 270 },
  ]);
  const ocrVertCands = buildVectorDimensionCandidates(1, 200, 200, ocrVertSpans, [], newStd);
  assert.equal(ocrVertCands.length, 1);
  assert.equal(ocrVertCands[0].dimension.nominal, 0.7);
  assert.equal(ocrVertCands[0].dimension.tolPlus, 0.3);
  assert.equal(ocrVertCands[0].dimension.tolMinus, 0);

  // 9e. Mixed half-width ASCII + full-width CJK capture box clipping (Image 1 regression: 29 chars!)
  const mixedText = "[3]1122.2±0.85满足尺寸/检具/对手件互配均可";
  const [mStart, mEnd] = computeWeightedSpanFractions(mixedText, 3, 14);
  assert.ok(mStart > 0.045 && mStart < 0.065, `Weighted startFrac should sit between ']' (4.5%) and '1' (6.1%), got ${mStart}`);
  assert.ok(mEnd > 0.32 && mEnd < 0.355, `Weighted endFrac should sit right after '0.85' (~33.5%, not 48.3%), got ${mEnd}`);
  const mixedSpan: VectorTextSpan = {
    str: mixedText,
    ox: 100, oy: 200, ux: 1, uy: 0, vx: 0, vy: -1,
    orientation: 0, advance: 290, fontHeight: 10,
    bbox: { x: 100, y: 190, width: 290, height: 11 },
  };
  const mixedCands = buildVectorDimensionCandidates(1, 1000, 700, [mixedSpan], [], newStd);
  assert.equal(mixedCands.length, 1);
  assert.equal(mixedCands[0].dimension.nominal, 1122.2);
  assert.equal(mixedCands[0].dimension.tolPlus, 0.85);
  // Left edge must NOT chop off the first "1" (old uniform 3/29*290 = 30 -> x=130; true [3] ends ~x=116.5)
  assert.ok(mixedCands[0].highlightBbox.x < 118, `Capture box left edge should wrap leading '1', got x=${mixedCands[0].highlightBbox.x}`);
  // Right edge must NOT swallow "满足尺" (old uniform 14/29*290 = 140 -> x2=240; true 0.85 ends ~x=197)
  const mixedRight = mixedCands[0].highlightBbox.x + mixedCands[0].highlightBbox.width;
  assert.ok(mixedRight < 204 && mixedRight > 192, `Capture box right edge should stop right after '0.85', got x2=${mixedRight}`);

  // 9f. Non-occluding leader line endpoints stop strictly on the outer edge of bbox
  const box = { x: 200, y: 150, width: 80, height: 14 };
  const segAbove = computeLeaderLineSegment(240, 110, 10, box);
  assert.ok(segAbove && segAbove.x2 === 240 && segAbove.y2 === 150, "Balloon above should attach to top border (never inside box)");
  const segBelow = computeLeaderLineSegment(240, 200, 10, box);
  assert.ok(segBelow && segBelow.x2 === 240 && segBelow.y2 === 164, "Balloon below should attach to bottom border (never inside box)");
  const segDiag = computeLeaderLineSegment(310, 120, 10, box);
  assert.ok(segDiag && segDiag.x2 === 280 && segDiag.y2 === 150, "Diagonal balloon should attach to nearest corner");
  assert.equal(computeLeaderLineSegment(240, 157, 10, box), null, "Balloon inside box should produce no leader line");

  // 9g. On-demand OCR model resolution & preference normalization
  assert.equal(normalizePreferences({}).activeOcrModelId, "ppocr-v4-zh");
  assert.equal(normalizePreferences({ activeOcrModelId: "custom-model" }).activeOcrModelId, "custom-model");
  assert.equal(
    resolveReadyOcrModel(
      [
        {
          id: "ppocr-v4-zh", name: "PP-OCRv4", version: "1.4.2", engine: "rapidocr-onnx",
          description: "", downloadBytes: 100, installedBytes: 0, installed: false,
          recommended: true, languages: [], detFile: "a", recFile: "b", dictFile: "c", localDir: "",
        },
      ],
      "ppocr-v4-zh",
    ),
    null,
  );
  assert.equal(
    resolveReadyOcrModel(
      [
        {
          id: "m1", name: "M1", version: "1", engine: "rapidocr-onnx",
          description: "", downloadBytes: 100, installedBytes: 100, installed: true,
          recommended: true, languages: [], detFile: "a", recFile: "b", dictFile: "c", localDir: "",
        },
        {
          id: "m2", name: "M2", version: "1", engine: "rapidocr-onnx",
          description: "", downloadBytes: 100, installedBytes: 100, installed: true,
          recommended: false, languages: [], detFile: "a", recFile: "b", dictFile: "c", localDir: "",
        },
      ],
      "m2",
    )?.id,
    "m2",
  );

  // 9h. Dense 14-row CAD staircase (空白.png / 全自动1.png): ZERO capture-box overlaps & ZERO leader-through-box crossings!
  const stairRows = [
    ["131.6", 120, 100],
    ["254.34", 155, 109.5],
    ["270.84", 162, 119],
    ["329", 185, 128.5],
    ["460.6", 222, 138],
    ["517.54", 236, 147.5],
    ["534.04", 242, 157],
    ["559.3", 252, 166.5],
    ["692.25", 295, 176],
    ["823.85", 336, 185.5],
    ["880.94", 354, 195],
    ["897.44", 360, 204.5],
    ["955.45", 378, 214],
    ["1087.05", 418, 223.5],
  ] as const;
  const stairSpans: VectorTextSpan[] = stairRows.map(([str, ox, oy]) => ({
    str,
    ox,
    oy,
    ux: 1,
    uy: 0,
    vx: 0,
    vy: -1,
    orientation: 0 as const,
    advance: str.length * 4.9,
    fontHeight: 8.5,
    bbox: { x: ox, y: oy - 7.14, width: str.length * 4.9, height: 8.0 },
  }));
  const stairCands = buildVectorDimensionCandidates(2, 842, 595, stairSpans, [], newStd);
  assert.equal(stairCands.length, stairRows.length);
  for (let i = 0; i < stairCands.length; i++) {
    for (let j = i + 1; j < stairCands.length; j++) {
      const a = stairCands[i].highlightBbox;
      const b = stairCands[j].highlightBbox;
      const overlaps =
        a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
      assert.equal(
        overlaps,
        false,
        `Dense capture boxes #${i} (${stairCands[i].rawText}) and #${j} (${stairCands[j].rawText}) must NEVER overlap`,
      );
    }
  }
  const stairPlaced = buildAutoBalloonMarkers(
    stairCands,
    842,
    595,
    { ...DEFAULT_STYLE, size: 10, textSize: 5, borderWidth: 0.6 },
    1,
    [],
    () => `stair-${Math.random()}`,
  );
  assert.equal(stairPlaced.length, stairRows.length);
  for (let i = 0; i < stairPlaced.length; i++) {
    const m = stairPlaced[i];
    const ownBox = m.dimension?.bbox;
    assert.ok(ownBox);
    const seg = computeLeaderLineSegment(m.x, m.y, m.size / 2, ownBox);
    if (seg) {
      const isOrthogonal = Math.abs(seg.x1 - seg.x2) < 0.15 || Math.abs(seg.y1 - seg.y2) < 0.15;
      assert.equal(
        isOrthogonal,
        true,
        `Leader line for #${m.number} (${m.dimension?.rawText}) must be strictly orthogonal (horizontal/vertical), got (${seg.x1},${seg.y1})->(${seg.x2},${seg.y2})`,
      );
      const leaderLen = Math.hypot(seg.x2 - seg.x1, seg.y2 - seg.y1);
      assert.ok(
        leaderLen <= m.size * 2.6,
        `Leader line for #${m.number} (${m.dimension?.rawText}) should stay close to its box (got len=${leaderLen.toFixed(1)}, size=${m.size})`,
      );
      for (let j = 0; j < stairPlaced.length; j++) {
        if (i === j) continue;
        const otherBox = stairPlaced[j].dimension!.bbox!;
        assert.equal(
          segmentIntersectsRect(seg.x1, seg.y1, seg.x2, seg.y2, otherBox),
          false,
          `Leader line for #${m.number} (${m.dimension?.rawText}) must NOT cross sibling capture box #${stairPlaced[j].number} (${stairPlaced[j].dimension?.rawText})`,
        );
      }
    }
  }

  // 9i. CAD cyan-line stripper & blank-area ink guard (OCR框选3.png regression: never hallucinate "二")
  const mkRgba = (w: number, h: number) => {
    const data = new Uint8Array(w * h * 4).fill(255);
    return { data, width: w, height: h };
  };
  const setPx = (img: { data: Uint8Array; width: number }, x: number, y: number, r: number, g: number, b: number) => {
    const idx = (y * img.width + x) * 4;
    img.data[idx] = r;
    img.data[idx + 1] = g;
    img.data[idx + 2] = b;
    img.data[idx + 3] = 255;
  };
  // Blank white + 2 bright cyan horizontal CAD dimension lines
  const cyanBlank = mkRgba(60, 30);
  for (let x = 0; x < 60; x++) {
    setPx(cyanBlank, x, 8, 0, 240, 245);
    setPx(cyanBlank, x, 20, 0, 240, 245);
  }
  assert.equal(
    hasMeaningfulDarkInk(stripLightCadLines(cyanBlank)),
    false,
    "Cyan-only CAD dimension lines must be stripped so blank marquee never triggers phantom OCR",
  );
  // Single 1px black border line must also be rejected
  const borderLineOnly = mkRgba(60, 30);
  for (let x = 0; x < 60; x++) setPx(borderLineOnly, x, 2, 0, 0, 0);
  assert.equal(hasMeaningfulDarkInk(stripLightCadLines(borderLineOnly)), false, "Single 1px border line must not pass ink check");
  // Real black digit strokes over cyan lines must pass cleanly
  const blackDigits = mkRgba(60, 30);
  for (let x = 0; x < 60; x++) setPx(blackDigits, x, 24, 0, 245, 250);
  for (let y = 6; y <= 20; y++) {
    setPx(blackDigits, 12, y, 10, 10, 10);
    setPx(blackDigits, 13, y, 10, 10, 10);
    setPx(blackDigits, 24, y, 10, 10, 10);
    setPx(blackDigits, 36, y, 10, 10, 10);
  }
  assert.equal(hasMeaningfulDarkInk(stripLightCadLines(blackDigits)), true, "Real black digits over cyan line must be preserved");

  // 9j. Reveal animation & camera follow preferences
  const defaultAnimPrefs = normalizePreferences({});
  assert.equal(defaultAnimPrefs.revealAnimationEnabled, true);
  assert.equal(defaultAnimPrefs.revealAnimationSpeed, 75);
  assert.equal(defaultAnimPrefs.revealFollowCamera, true);
  const clampedAnimPrefs = normalizePreferences({
    revealAnimationEnabled: false,
    revealAnimationSpeed: 999,
    revealFollowCamera: false,
  });
  assert.equal(clampedAnimPrefs.revealAnimationEnabled, false);
  assert.equal(clampedAnimPrefs.revealAnimationSpeed, 400);
  assert.equal(clampedAnimPrefs.revealFollowCamera, false);

  // 9k. PDF.js offline companion resource validation (Tauri MIME fallback regression)
  assert.equal(isValidPdfBinaryResource(new Uint8Array(0)), false, "Empty buffer must be rejected");
  const indexHtmlBytes = new Uint8Array(fs.readFileSync(path.resolve("index.html")));
  assert.equal(looksLikeHtmlDocument(indexHtmlBytes), true, "App index.html must be detected as HTML fallback");
  assert.equal(isValidPdfBinaryResource(indexHtmlBytes), false, "SPA index.html fallback must be rejected");
  assert.equal(
    isValidPdfBinaryResource(new TextEncoder().encode("\uFEFF  <!-- spa -->\n<HTML lang=\"zh-CN\">")),
    false,
    "BOM + comment + uppercase HTML fallback must be rejected",
  );
  assert.equal(
    isValidPdfBinaryResource(new TextEncoder().encode("<body>error</body>")),
    false,
    "Bare HTML body fallback must be rejected",
  );
  assert.equal(
    isValidPdfBinaryResource(new TextEncoder().encode("%!PS-Adobe-3.0 Resource-CMap\n")),
    true,
    "Unpacked text CMap must be accepted",
  );
  assert.equal(
    isValidPdfBinaryResource(new TextEncoder().encode("var x = 1 < 2;")),
    true,
    "JS fallback decoder must be accepted",
  );
  const cmapsDir = path.resolve("node_modules/pdfjs-dist/cmaps");
  const cmapFiles = fs.readdirSync(cmapsDir).filter((f) => f.endsWith(".bcmap"));
  assert.ok(cmapFiles.includes("UniGB-UTF16-H.bcmap"), "pdfjs-dist must include UniGB-UTF16-H.bcmap");
  for (const cmapFile of cmapFiles) {
    const bytes = new Uint8Array(fs.readFileSync(path.join(cmapsDir, cmapFile)));
    assert.equal(
      isValidPdfBinaryResource(bytes),
      true,
      `Bundled CMap ${cmapFile} must pass binary resource validation even when Tauri serves text/html`,
    );
  }
  for (const rel of [
    "node_modules/pdfjs-dist/standard_fonts/FoxitSerif.pfb",
    "node_modules/pdfjs-dist/iccs/CGATS001Compat-v2-micro.icc",
  ]) {
    const bytes = new Uint8Array(fs.readFileSync(path.resolve(rel)));
    assert.equal(isValidPdfBinaryResource(bytes), true, `Bundled asset ${rel} must pass validation`);
  }

  // 9l. SHX / outlined vector-stroke glyph clustering, de-lining, rasterization & scale-ratio filtering
  assert.equal(parseDimensionText("1:1.5", newStd), null, "Decimal detail-view scale ratio 1:1.5 must be rejected");
  assert.equal(parseDimensionText("1 : 1.5", newStd), null, "Spaced decimal scale ratio 1 : 1.5 must be rejected");

  const mkStroke = (opIdx: number, x: number, y: number, w: number, h: number): CandidateVectorStroke => ({
    opIdx,
    segs: [
      [x, y, x + w, y],
      [x + w, y, x + w, y + h],
      [x + w, y + h, x, y + h],
      [x, y + h, x, y],
    ],
    x,
    y,
    x2: x + w,
    y2: y + h,
    w,
    h,
    isFilled: false,
    hasCurve: false,
  });

  // Two tightly packed vertical ordinate dimensions separated by only 0.9pt horizontally (like 75.60 & 29.26)
  // must NEVER merge across columns!
  const packedVertStrokes: CandidateVectorStroke[] = [
    // Col 1: x=467.9..477.6 (w=9.7), 4 digits bottom-to-top
    mkStroke(1, 467.9, 55.5, 9.7, 4.5),
    mkStroke(2, 467.9, 48.7, 9.7, 4.6),
    mkStroke(3, 467.9, 39.6, 9.7, 4.6),
    mkStroke(4, 467.9, 33.9, 9.7, 3.4),
    // Col 2: x=478.5..488.2 (0.9pt gap!), 4 digits bottom-to-top
    mkStroke(5, 478.5, 55.5, 9.7, 4.5),
    mkStroke(6, 478.5, 48.7, 9.7, 4.6),
    mkStroke(7, 478.5, 39.6, 9.7, 4.6),
    mkStroke(8, 478.5, 32.8, 9.7, 4.6),
  ];
  const packedGlyphs = buildVectorStrokeGlyphs(packedVertStrokes);
  assert.equal(packedGlyphs.length, 8, "Adjacent vertical digits must stay distinct glyphs");
  const packedRuns = buildVectorStrokeWordRuns(packedGlyphs);
  assert.equal(packedRuns.length, 2, "Tightly packed vertical columns (0.9pt gap) must cluster into 2 disjoint runs");
  assert.equal(packedRuns[0].angleDeg, 270);
  assert.equal(packedRuns[1].angleDeg, 270);
  const strip = rasterizeWordRunUpright(packedRuns[0]);
  assert.equal(strip.height, 48, "Upright CRNN strip must render at native 48px height");
  assert.equal(hasMeaningfulDarkInk(strip), true, "Thickened upright vector strip must contain crisp dark ink");

  // Bidirectional clustering captures shorter leading '+' on "+0.15" and keeps lower standalone '0' separate
  const stackedTolStrokes: CandidateVectorStroke[] = [
    // '+' crossing bars (h=6.5) before '0' (h=9.8)
    { opIdx: 10, segs: [[264.4, 130.4, 264.4, 136.9]], x: 264.4, y: 130.4, x2: 264.4, y2: 136.9, w: 0, h: 6.5, isFilled: false, hasCurve: false },
    { opIdx: 11, segs: [[262.1, 133.7, 266.7, 133.7]], x: 262.1, y: 133.7, x2: 266.7, y2: 133.7, w: 4.6, h: 0, isFilled: false, hasCurve: false },
    mkStroke(12, 269.0, 128.8, 3.4, 9.8),
    mkStroke(13, 276.9, 128.8, 2.3, 9.8),
    mkStroke(14, 281.5, 128.8, 4.6, 9.8),
    // Lower standalone '0' shifted down by +13pt
    mkStroke(15, 269.0, 141.8, 3.4, 9.7),
  ];
  const stackedRuns = buildVectorStrokeWordRuns(buildVectorStrokeGlyphs(stackedTolStrokes));
  const upperTolRun = stackedRuns.find((r) => !r.single && r.angleDeg === 0);
  const lowerZeroRun = stackedRuns.find((r) => r.single && r.angleDeg === 0);
  assert.ok(upperTolRun, "Upper tolerance '+0.15' must form a horizontal run");
  assert.ok(upperTolRun.bbox.x <= 262.2, "Bidirectional clustering must include leading '+' sign");
  assert.ok(lowerZeroRun, "Lower standalone '0' must remain an independent single-digit run");
  const normalizedZero = postProcessVectorStrokeRec(lowerZeroRun, { text: "o", confidence: 0.61 });
  assert.equal(normalizedZero?.text, "0", "Standalone oval 'o' must normalize to '0' for unilateral tolerance pairing");

  // Horizontal scale ratio "1 : 1.5" merger must convert "1.5" right of ':' to "1:1.5" while leaving vertical dims untouched
  const scaleGlyphs = buildVectorStrokeGlyphs([
    mkStroke(20, 128, 46, 2.2, 9.8), // thin '1'
    { opIdx: 21, segs: [[138, 48, 138, 49.5]], x: 138, y: 48, x2: 138, y2: 49.5, w: 0, h: 1.5, isFilled: false, hasCurve: false },
    { opIdx: 22, segs: [[138, 52.5, 138, 54]], x: 138, y: 52.5, x2: 138, y2: 54, w: 0, h: 1.5, isFilled: false, hasCurve: false },
  ]);
  const colons = findHorizontalColonMarkers(scaleGlyphs);
  assert.equal(colons.length, 1, "Vertically aligned colon dots must be detected");
  const mergedScale = mergeHorizontalScaleRatioWithGlyphs(
    [
      { text: "1.5", bbox: { x: 147, y: 46, width: 11, height: 10 }, confidence: 0.99, angleDeg: 0 },
      { text: "420.53", bbox: { x: 142, y: 27, width: 10, height: 33 }, confidence: 0.99, angleDeg: 270 },
    ],
    colons,
    scaleGlyphs,
  );
  assert.equal(mergedScale[0].text, "1:1.5", "Horizontal '1.5' after '1 :' must merge into '1:1.5'");
  assert.equal(mergedScale[1].text, "420.53", "Vertical dimensions must never be affected by horizontal colon filter");

  // Bottom tolerance table with "未标尺寸 / 金属件公差 / 塑胶件公差" must be excluded from auto-ballooning
  const customTolTableSpans = ocrBoxesToTextSpans([
    { text: "未标尺寸", bbox: { x: 378, y: 492, width: 32, height: 8 }, confidence: 1, angleDeg: 0 },
    { text: "金属件公差", bbox: { x: 425, y: 492, width: 36, height: 8 }, confidence: 1, angleDeg: 0 },
    { text: "0.2", bbox: { x: 433, y: 532, width: 12, height: 6 }, confidence: 1, angleDeg: 0 },
    { text: "856±0.8", bbox: { x: 449, y: 128, width: 41, height: 10 }, confidence: 1, angleDeg: 0 },
  ]);
  const customTolCands = buildVectorDimensionCandidates(1, 842, 595, customTolTableSpans, [], newStd);
  assert.deepEqual(
    customTolCands.filter((c) => !c.excludedFromAuto).map((c) => c.rawText),
    ["856±0.8"],
    "Bottom '未标尺寸' tolerance table values must be excluded while main dimensions stay captured",
  );

  // 9m. Unified image quality settings for Excel embedded drawings (OOXML format mapping & high-DPI planning)
  assert.equal(resolveExcelImageFormat("png"), "png", "PNG must remain lossless PNG in Excel");
  assert.equal(resolveExcelImageFormat("jpg"), "jpg", "JPEG must remain JPEG in Excel");
  assert.equal(resolveExcelImageFormat("webp"), "jpg", "WebP must fall back to Excel-compatible JPEG");
  const a3At300Plan = imagePlan({ width: 1191, height: 842 }, 300 / 72, "png", IMAGE_BUDGETS.safe);
  assert.ok(a3At300Plan.width >= 4960 && a3At300Plan.height >= 3500, "A3 300 DPI Excel embed must not be capped to 2400px");
  assert.equal(a3At300Plan.tiled, true, "A3 300 DPI PNG must engage tiled stripe rendering automatically");
  const excelPngBytes = await buildCmmExcelBytes({
    markers: [],
    standard: newStd,
    embeddedImages: [
      {
        bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        ext: "png",
        width: a3At300Plan.width,
        height: a3At300Plan.height,
        name: "A3_300dpi_p1",
      },
    ],
  });
  const { default: JSZipCheck } = await import("jszip");
  const excelZip = await JSZipCheck.loadAsync(excelPngBytes);
  assert.ok(excelZip.file("xl/media/image1.png"), "PNG embedded drawing must be written to xl/media/image1.png");
  const excelCt = await excelZip.file("[Content_Types].xml")!.async("string");
  assert.ok(excelCt.includes('Extension="png"'), "[Content_Types].xml must register png extension");

  // 9n. 14 Special Tolerance Symbols (GD&T) + Normal Ø (直径) & R (半径) classification, parsing & CAD recognition
  assert.equal(SPECIAL_TOLERANCE_SYMBOLS.length, 14, "Must register all 14 standard GD&T special tolerance symbols");
  assert.equal(dimensionSourceLabel("gdt"), "特殊符号");

  // Parse all 14 GD&T special symbols (with Ø tolerance zones, modifiers, and datums)
  const gdtCases: Array<[string, GdtSymbolChar, number, boolean, string | undefined]> = [
    ["⏤ 0.02", "⏤", 0.02, false, undefined],
    ["⏥ 0.05", "⏥", 0.05, false, undefined],
    ["○ 0.01", "○", 0.01, false, undefined],
    ["⌭ 0.03", "⌭", 0.03, false, undefined],
    ["⊥ 0.05 A", "⊥", 0.05, false, "A"],
    ["∥ 0.04 A", "∥", 0.04, false, "A"],
    ["∠ 0.08 A", "∠", 0.08, false, "A"],
    ["⌖ | Ø0.2 Ⓜ | A | B", "⌖", 0.2, true, "A|B"],
    ["◎ Ø0.05 A", "◎", 0.05, true, "A"],
    ["⌯ 0.06 A-B", "⌯", 0.06, false, "A-B"],
    ["↗ 0.03 A", "↗", 0.03, false, "A"],
    ["⌰ 0.05 A", "⌰", 0.05, false, "A"],
    ["⌒ 0.1", "⌒", 0.1, false, undefined],
    ["⌓ 0.15 A B", "⌓", 0.15, false, "A|B"],
  ];
  for (const [text, expectedSym, expectedNom, expectedZone, expectedDatum] of gdtCases) {
    const res = parseDimensionText(text, newStd);
    assert.ok(res, `Failed to parse GD&T special callout: ${text}`);
    assert.equal(res.dimension.sourceKind, "gdt", `${text} must classify as special symbol (gdt)`);
    assert.equal(res.dimension.gdtSymbol, expectedSym, `Wrong canonical symbol for ${text}`);
    assert.equal(res.dimension.nominal, expectedNom, `Wrong nominal for ${text}`);
    assert.equal(res.dimension.tolPlus, 0, `GD&T +Tol must be 0 for ${text}`);
    assert.equal(res.dimension.tolMinus, expectedNom, `GD&T -Tol must equal value for ${text}`);
    assert.equal(Boolean(res.dimension.gdtDiameterZone), expectedZone, `Wrong Ø zone flag for ${text}`);
    assert.equal(res.dimension.gdtDatum, expectedDatum, `Wrong datum for ${text}`);
  }
  // CAD GDT font decoding (AMGDT / gdt.shx / AIGDT)
  assert.equal(decodeCadGdtFontText("jn"), "⌖Ø");
  assert.equal(decodeCadGdtFontText("c"), "⏥");
  assert.equal(decodeCadGdtFontText("b"), "⊥");
  assert.equal(decodeCadGdtFontText("t"), "⌰");

  // Ø (直径) & R (半径) classified as NORMAL dimensions (never 'gdt') with preserved featureSymbol
  const normalFeatureCases: Array<[string, "Ø" | "R" | "SØ" | "SR", number, "standard" | "explicit"]> = [
    ["Ø26", "Ø", 26, "standard"],
    ["16*Ø26", "Ø", 26, "standard"],
    ["4-Ø10", "Ø", 10, "standard"],
    ["4X Ø8.5", "Ø", 8.5, "standard"],
    ["Φ12.5±0.1", "Ø", 12.5, "explicit"],
    ["⌀20 +0.1 -0", "Ø", 20, "explicit"],
    ["直径3", "Ø", 3, "standard"],
    ["R11.85", "R", 11.85, "standard"],
    ["(R11.85)", "R", 11.85, "standard"],
    ["4-R3", "R", 3, "standard"],
    ["2×R5±0.1", "R", 5, "explicit"],
    ["半径5", "R", 5, "standard"],
    ["SR10", "SR", 10, "standard"],
    ["SØ15", "SØ", 15, "standard"],
  ];
  for (const [text, expectedFeat, expectedNom, expectedKind] of normalFeatureCases) {
    const res = parseDimensionText(text, newStd);
    assert.ok(res, `Failed to parse normal feature dimension: ${text}`);
    assert.equal(res.dimension.sourceKind, expectedKind, `${text} must be normal (${expectedKind}), NOT gdt`);
    assert.equal(res.dimension.featureSymbol, expectedFeat, `Wrong featureSymbol for ${text}`);
    assert.equal(res.dimension.nominal, expectedNom, `Wrong nominal for ${text}`);
  }
  assert.equal(parseDimensionText("Ra1.6", newStd), null, "Surface roughness Ra1.6 must NOT be misparsed as Radius R");
  assert.equal(parseDimensionText("Rz6.3", newStd), null, "Surface roughness Rz6.3 must NOT be misparsed as Radius R");
  assert.ok(formatDimensionSummary(parseDimensionText("4-Ø10", newStd)!.dimension).startsWith("Ø10 "));
  assert.ok(formatDimensionSummary(parseDimensionText("4-R3", newStd)!.dimension).startsWith("R3 "));
  assert.equal(dimensionDetailedLabel(parseDimensionText("Ø26", newStd)!.dimension), "直径 · 未注约定");
  assert.equal(dimensionDetailedLabel(parseDimensionText("R5±0.1", newStd)!.dimension), "半径 · 自带公差");
  assert.equal(dimensionDetailedLabel(parseDimensionText("⌖ Ø0.2 A", newStd)!.dimension), "特殊 · 位置度");
  assert.equal(formatDimensionParts(parseDimensionText("⌖ Ø0.2 A", newStd)!.dimension).gdtDatum, "A");

  // 9o. Geometric 14-Symbol Classifier (independent CAD strokes in 0° & 270°, plus real pdf-lib -> pdfjs-dist & raster tests!)
  const makeCircle = (cx: number, cy: number, r: number, n = 24): SimpleSegment[] =>
    Array.from({ length: n }, (_, k) => {
      const a0 = (k / n) * Math.PI * 2;
      const a1 = ((k + 1) / n) * Math.PI * 2;
      return [cx + Math.cos(a0) * r, cy + Math.sin(a0) * r, cx + Math.cos(a1) * r, cy + Math.sin(a1) * r];
    });
  const makeArch = (cx: number, cy: number, r: number, n = 16): SimpleSegment[] =>
    Array.from({ length: n }, (_, k) => {
      const a0 = Math.PI + (k / n) * Math.PI;
      const a1 = Math.PI + ((k + 1) / n) * Math.PI;
      return [cx + Math.cos(a0) * r, cy + Math.sin(a0) * r, cx + Math.cos(a1) * r, cy + Math.sin(a1) * r];
    });

  // Independent CAD-style vector definitions for all 14 symbols (centered in a 14x14pt compartment)
  const cadSymbolStrokes: Array<[GdtSymbolChar, SimpleSegment[], string]> = [
    ["⏤", [[2, 7, 12, 7]], "straightness"],
    ["⏥", [[1.5, 10, 9.5, 10], [9.5, 10, 12.5, 4], [12.5, 4, 4.5, 4], [4.5, 4, 1.5, 10]], "flatness"],
    ["○", makeCircle(7, 7, 4.5), "circularity"],
    ["⌭", [...makeCircle(7, 7, 2.7), [1.8, 11.5, 4.8, 2.5], [9.2, 11.5, 12.2, 2.5]], "cylindricity"],
    ["⊥", [[2, 11.5, 12, 11.5], [7, 11.5, 7, 2.5]], "perpendicularity"],
    ["∥", [[4, 11.5, 6.5, 2.5], [7.5, 11.5, 10, 2.5]], "parallelism-slanted"],
    ["∥", [[5.2, 11.5, 5.2, 2.5], [8.8, 11.5, 8.8, 2.5]], "parallelism-vertical"],
    ["∠", [[2, 11, 12, 11], [2, 11, 10.5, 3]], "angularity"],
    ["⌖", [...makeCircle(7, 7, 3.2), [1.8, 7, 12.2, 7], [7, 1.8, 7, 12.2]], "position"],
    ["◎", [...makeCircle(7, 7, 4.8), ...makeCircle(7, 7, 2.3)], "concentricity"],
    ["⌯", [[4.2, 4, 9.8, 4], [2, 7, 12, 7], [4.2, 10, 9.8, 10]], "symmetry-iso"],
    ["⌯", [[2.5, 4, 11.5, 4], [2.5, 7, 11.5, 7], [2.5, 10, 11.5, 10]], "symmetry-equal"],
    ["↗", [[3.2, 11.5, 10.5, 2.5], [10.5, 2.5, 7.0, 4.0], [10.5, 2.5, 10.6, 6.2]], "circular-runout"],
    [
      "⌰",
      [
        [1.8, 11.5, 8.2, 11.5],
        [1.8, 11.5, 6.5, 2.5],
        [6.5, 2.5, 4.0, 4.5],
        [6.5, 2.5, 7.0, 5.6],
        [8.2, 11.5, 12.8, 2.5],
        [12.8, 2.5, 10.2, 4.5],
        [12.8, 2.5, 13.0, 5.6],
      ],
      "total-runout",
    ],
    ["⌒", makeArch(7, 9.5, 4.8), "profile-line"],
    ["⌓", [...makeArch(7, 9.5, 4.8), [2.2, 9.5, 11.8, 9.5]], "profile-surface"],
  ];

  for (const [expected, segs, label] of cadSymbolStrokes) {
    const cls0 = classifyGdtSymbolFromStrokes(segs, 0);
    assert.equal(cls0?.symbol, expected, `Horizontal 0° stroke classifier failed on ${label} (got ${cls0?.symbol})`);
    // Rotate into 270° vertical CAD orientation ((x,y) -> (y, -x)) and verify classifier recovers exact symbol!
    const segs270: SimpleSegment[] = segs.map(([x1, y1, x2, y2]) => [y1, -x1, y2, -x2]);
    const cls270 = classifyGdtSymbolFromStrokes(segs270, 270);
    assert.equal(cls270?.symbol, expected, `Vertical 270° stroke classifier failed on ${label} (got ${cls270?.symbol})`);
  }

  // Real PDF-lib -> PDF.js 6.5.438 end-to-end vector GD&T frame + Ø + R extraction test!
  const { StandardFonts, rgb } = await import("pdf-lib");
  const gdtPdf = await PDFDocument.create();
  const gdtPage = gdtPdf.addPage([842, 595]);
  const helv = await gdtPdf.embedFont(StandardFonts.Helvetica);

  // Draw all 14 real vector GD&T feature control frames on the page (PDF y-up coordinates!)
  const gdtPdfExpected: Array<{ sym: GdtSymbolChar; val: string; datum?: string }> = [
    { sym: "⏤", val: "0.02" },
    { sym: "⏥", val: "0.05" },
    { sym: "○", val: "0.01" },
    { sym: "⌭", val: "0.03" },
    { sym: "⊥", val: "0.04", datum: "A" },
    { sym: "∥", val: "0.02", datum: "A" },
    { sym: "∠", val: "0.08", datum: "A" },
    { sym: "⌖", val: "0.2", datum: "A" },
    { sym: "◎", val: "0.05", datum: "A" },
    { sym: "⌯", val: "0.06", datum: "A" },
    { sym: "↗", val: "0.03", datum: "A" },
    { sym: "⌰", val: "0.07", datum: "A" },
    { sym: "⌒", val: "0.1" },
    { sym: "⌓", val: "0.15", datum: "A" },
  ];
  const primaryStrokeBySym = new Map<GdtSymbolChar, SimpleSegment[]>();
  for (const [sym, segs] of cadSymbolStrokes) {
    if (!primaryStrokeBySym.has(sym)) primaryStrokeBySym.set(sym, segs);
  }
  const pageH = 595;
  gdtPdfExpected.forEach((item, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const fx = 60 + col * 240;
    const fyTop = 60 + row * 48; // viewport y-down top
    const fh = 16;
    const w0 = 16;
    const w1 = 36;
    const w2 = item.datum ? 16 : 0;
    const totalW = w0 + w1 + w2;
    const toPdfY = (vy: number) => pageH - vy;

    // Draw frame outer & compartment dividers using separate line segments (just like AutoCAD!)
    const drawSegPdf = (ax: number, ay: number, bx: number, by: number) => {
      gdtPage.drawLine({
        start: { x: ax, y: toPdfY(ay) },
        end: { x: bx, y: toPdfY(by) },
        thickness: 0.7,
        color: rgb(0, 0, 0),
      });
    };
    drawSegPdf(fx, fyTop, fx + totalW, fyTop);
    drawSegPdf(fx, fyTop + fh, fx + totalW, fyTop + fh);
    drawSegPdf(fx, fyTop, fx, fyTop + fh);
    drawSegPdf(fx + w0, fyTop, fx + w0, fyTop + fh);
    drawSegPdf(fx + w0 + w1, fyTop, fx + w0 + w1, fyTop + fh);
    if (w2 > 0) drawSegPdf(fx + totalW, fyTop, fx + totalW, fyTop + fh);

    // Draw Compartment 0 vector symbol
    const symSegs = primaryStrokeBySym.get(item.sym)!;
    for (const [sx1, sy1, sx2, sy2] of symSegs) {
      drawSegPdf(fx + 1 + sx1, fyTop + 1 + sy1, fx + 1 + sx2, fyTop + 1 + sy2);
    }

    // Draw Compartment 1 numeric value text & optional Compartment 2 datum letter
    gdtPage.drawText(item.val, {
      x: fx + w0 + 6,
      y: toPdfY(fyTop + fh - 4),
      size: 9,
      font: helv,
      color: rgb(0, 0, 0),
    });
    if (item.datum) {
      gdtPage.drawText(item.datum, {
        x: fx + w0 + w1 + 5,
        y: toPdfY(fyTop + fh - 4),
        size: 9,
        font: helv,
        color: rgb(0, 0, 0),
      });
    }
  });
  // Also add normal Ø & R dimensions on the same PDF page
  gdtPage.drawText("4-Ø10", { x: 560, y: pageH - 80, size: 10, font: helv });
  gdtPage.drawText("R11.85", { x: 560, y: pageH - 120, size: 10, font: helv });
  gdtPage.drawText("Ø26±0.1", { x: 560, y: pageH - 160, size: 10, font: helv });

  const gdtPdfBytes = await gdtPdf.save();
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const loadingTask = pdfjs.getDocument({ data: gdtPdfBytes, useSystemFonts: false, disableFontFace: true });
  const loadedPdf = await loadingTask.promise;
  const loadedPage = await loadedPdf.getPage(1);
  const realAnalysis = await analyzePdfPageVector(loadedPage, 1, newStd);
  await loadingTask.destroy();

  const detectedGdtCands = realAnalysis.allCandidates.filter((c) => c.dimension.sourceKind === "gdt");
  assert.equal(detectedGdtCands.length, 14, `Expected all 14 real vector GD&T frames from PDF.js 6.5.438, got ${detectedGdtCands.length}`);
  for (const exp of gdtPdfExpected) {
    const found = detectedGdtCands.find(
      (c) => c.dimension.gdtSymbol === exp.sym && c.dimension.nominal === Number(exp.val),
    );
    assert.ok(
      found,
      `Real PDF.js vector analysis missed GD&T symbol ${exp.sym} (${exp.val}). Found: ${detectedGdtCands.map((c) => `${c.dimension.gdtSymbol}:${c.dimension.nominal}`).join(", ")}`,
    );
    assert.equal(found.dimension.gdtDatum, exp.datum, `Wrong datum on real PDF GD&T frame ${exp.sym}`);
  }
  const realDiam10 = realAnalysis.allCandidates.find((c) => c.dimension.nominal === 10 && c.dimension.featureSymbol === "Ø");
  const realRad1185 = realAnalysis.allCandidates.find((c) => c.dimension.nominal === 11.85 && c.dimension.featureSymbol === "R");
  const realDiam26 = realAnalysis.allCandidates.find((c) => c.dimension.nominal === 26 && c.dimension.featureSymbol === "Ø");
  assert.ok(realDiam10 && realDiam10.dimension.sourceKind === "standard", "4-Ø10 must be recognized as normal Ø diameter");
  assert.ok(realRad1185 && realRad1185.dimension.sourceKind === "standard", "R11.85 must be recognized as normal R radius");
  assert.ok(realDiam26 && realDiam26.dimension.sourceKind === "explicit", "Ø26±0.1 must be recognized as explicit Ø diameter");

  // Raster GD&T frame detection + 14-symbol classification + leading Ø pixel verification
  const drawRasterSeg = (img: { data: Uint8Array; width: number; height: number }, x1: number, y1: number, x2: number, y2: number, r = 0.9) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) * 2));
    for (let s = 0; s <= steps; s++) {
      const px = x1 + ((x2 - x1) * s) / steps;
      const py = y1 + ((y2 - y1) * s) / steps;
      for (let dy = -Math.ceil(r); dy <= Math.ceil(r); dy++) {
        for (let dx = -Math.ceil(r); dx <= Math.ceil(r); dx++) {
          if (dx * dx + dy * dy > (r + 0.35) * (r + 0.35)) continue;
          const ix = Math.round(px + dx);
          const iy = Math.round(py + dy);
          if (ix >= 0 && ix < img.width && iy >= 0 && iy < img.height) {
            setPx(img, ix, iy, 15, 15, 15);
          }
        }
      }
    }
  };
  for (const [expected, segs, label] of cadSymbolStrokes) {
    const rImg = mkRgba(140, 56);
    // Draw a 2-compartment raster GD&T frame: x=10..126, y=10..44 (H=34, comp0=34px, comp1=82px)
    drawRasterSeg(rImg, 10, 10, 126, 10, 0.8);
    drawRasterSeg(rImg, 10, 44, 126, 44, 0.8);
    drawRasterSeg(rImg, 10, 10, 10, 44, 0.8);
    drawRasterSeg(rImg, 44, 10, 44, 44, 0.8);
    drawRasterSeg(rImg, 126, 10, 126, 44, 0.8);
    // Draw symbol inside Compartment 0 (scale 14x14 -> 24x24 inside 15..39)
    for (const [sx1, sy1, sx2, sy2] of segs) {
      drawRasterSeg(rImg, 15 + (sx1 / 14) * 24, 15 + (sy1 / 14) * 24, 15 + (sx2 / 14) * 24, 15 + (sy2 / 14) * 24, 0.9);
    }
    // Draw dummy digit ink inside Compartment 1
    drawRasterSeg(rImg, 56, 18, 56, 36, 1.0);
    drawRasterSeg(rImg, 72, 18, 84, 36, 1.0);

    const rFrames = detectRasterGdtFrames(rImg);
    assert.equal(rFrames.length, 1, `Raster GD&T frame detector missed frame for ${label}`);
    assert.equal(
      rFrames[0].detectedSymbol,
      expected,
      `Raster GD&T 14-symbol classifier failed on ${label} (got ${rFrames[0].detectedSymbol})`,
    );
  }

  // Leading 'Ø' raster verifier: distinguishes Ø26 from plain 026
  const diamCrop = mkRgba(64, 32);
  for (const [x1, y1, x2, y2] of makeCircle(16, 16, 8, 28)) drawRasterSeg(diamCrop, x1, y1, x2, y2, 0.9);
  drawRasterSeg(diamCrop, 9, 27, 23, 5, 0.9); // diagonal slash of Ø
  drawRasterSeg(diamCrop, 36, 8, 48, 24, 0.9); // next digit
  assert.equal(hasLeadingDiameterGlyphInRgba(diamCrop), true, "Leading Ø raster crop must be verified as diameter");

  const zeroCrop = mkRgba(64, 32);
  for (const [x1, y1, x2, y2] of makeCircle(16, 16, 8, 28)) drawRasterSeg(zeroCrop, x1 * 0.72 + 4.5, y1, x2 * 0.72 + 4.5, y2, 0.9);
  drawRasterSeg(zeroCrop, 36, 8, 48, 24, 0.9);
  assert.equal(hasLeadingDiameterGlyphInRgba(zeroCrop), false, "Plain leading '0' without slash must NOT be misclassified as Ø");

  // Vector-stroke 'Ø' glyph detection (circle + diagonal slash -> knownSymbol === 'Ø', plain circle -> undefined)
  const diamVecSegs: SimpleSegment[] = [...makeCircle(10, 10, 4, 20), [7, 15, 13, 5]];
  assert.equal(isVectorGlyphDiameterSymbol(diamVecSegs, 0), true, "Vector circle + diagonal slash must classify as Ø");
  assert.equal(isVectorGlyphDiameterSymbol(makeCircle(10, 10, 4, 20), 0), false, "Plain vector circle must NOT classify as Ø");
  const diamGlyphs = buildVectorStrokeGlyphs([
    { opIdx: 100, segs: makeCircle(10, 10, 4, 20), x: 6, y: 6, x2: 14, y2: 14, w: 8, h: 8, isFilled: false, hasCurve: true },
    { opIdx: 101, segs: [[7, 15, 13, 5]], x: 7, y: 5, x2: 13, y2: 15, w: 6, h: 10, isFilled: false, hasCurve: false },
  ]);
  assert.equal(diamGlyphs.length, 1);
  assert.equal(diamGlyphs[0].knownSymbol, "Ø", "Merged circle+slash SHX stroke glyph must be tagged knownSymbol='Ø'");

  // Verify detectVectorGdtFramesFromPrimitives catches stacked 2-row frames too
  const stackedFrames = detectVectorGdtFramesFromPrimitives(
    [
      { y: 100, x1: 50, x2: 120 },
      { y: 116, x1: 50, x2: 120 },
      { y: 132, x1: 50, x2: 120 },
    ],
    [
      { x: 50, y1: 100, y2: 132 },
      { x: 66, y1: 100, y2: 132 },
      { x: 104, y1: 100, y2: 132 },
      { x: 120, y1: 100, y2: 132 },
    ],
    [
      {
        segs: primaryStrokeBySym.get("⌖")!.map(([a, b, c, d]) => [51 + a, 101 + b, 51 + c, 101 + d]),
        x: 52, y: 102, x2: 64, y2: 114, isFilled: false,
      },
      {
        segs: primaryStrokeBySym.get("⊥")!.map(([a, b, c, d]) => [51 + a, 117 + b, 51 + c, 117 + d]),
        x: 52, y: 118, x2: 64, y2: 130, isFilled: false,
      },
    ],
  );
  assert.equal(stackedFrames.length, 2, "Stacked 2-row composite GD&T frame must reconstruct both rows");
  const stackedSyms = new Set(stackedFrames.map((f) => f.detectedSymbol));
  assert.ok(stackedSyms.has("⌖") && stackedSyms.has("⊥"), "Both stacked GD&T rows must classify exact symbols");

  // Editable PDF roundtrip preserves featureSymbol (Ø / R) & GD&T symbol + datum + zone
  const richPdfBytes = await writePdf(
    baseBytes,
    [
      {
        ...DEFAULT_STYLE,
        id: "rich-gdt",
        page: 1,
        x: 100,
        y: 120,
        number: 1,
        pdfX: 100,
        pdfY: 722,
        pdfScale: 1,
        rotation: 0,
        dimension: parseDimensionText("⌖ | Ø0.2 | A | B", newStd)!.dimension,
      },
      {
        ...DEFAULT_STYLE,
        id: "rich-diam",
        page: 1,
        x: 200,
        y: 120,
        number: 2,
        pdfX: 200,
        pdfY: 722,
        pdfScale: 1,
        rotation: 0,
        dimension: parseDimensionText("4-Ø10", newStd)!.dimension,
      },
      {
        ...DEFAULT_STYLE,
        id: "rich-rad",
        page: 1,
        x: 300,
        y: 120,
        number: 3,
        pdfX: 300,
        pdfY: 722,
        pdfScale: 1,
        rotation: 0,
        dimension: parseDimensionText("R11.85", newStd)!.dimension,
      },
    ],
    { editable: true, nextNumber: 4 },
  );
  const richRead = await readEditablePdf(richPdfBytes);
  assert.equal(richRead.markers?.[0].dimension?.gdtSymbol, "⌖");
  assert.equal(richRead.markers?.[0].dimension?.gdtDiameterZone, true);
  assert.equal(richRead.markers?.[0].dimension?.gdtDatum, "A|B");
  assert.equal(richRead.markers?.[1].dimension?.featureSymbol, "Ø");
  assert.equal(richRead.markers?.[2].dimension?.featureSymbol, "R");

  // 9p. Regression tests for SolidWorks drawings:
  // (1) Compact 9pt Position frame | ⌖ | Ø 0.00 | A | drawn in ONE batched PDF path with vector Ø & inset crosshair
  // (2) "13.25 T.S." / "13.25 t.s" / "13.25±0.1 T.S." / "Ø13.25 T.S." classified as normal dimensions
  // (3) Two-column English NOTES: / NOTES CONT.: technical requirements (incl. (1)..(17) & 4 inline GD&T frames) excluded!
  for (const [tsText, expNom, expKind, expFeat] of [
    ["13.25 T.S.", 13.25, "standard", undefined],
    ["13.25 t.s", 13.25, "standard", undefined],
    ["13.25 t.s.", 13.25, "standard", undefined],
    ["13.25 TS", 13.25, "standard", undefined],
    ["13.25 ± 0.1 T.S.", 13.25, "explicit", undefined],
    ["Ø13.25 T.S.", 13.25, "standard", "Ø"],
    ["R5.5 T.S.", 5.5, "standard", "R"],
    ["24.5 TYP.", 24.5, "standard", undefined],
    ["18.0 REF.", 18, "standard", undefined],
  ] as const) {
    const r = parseDimensionText(tsText, newStd);
    assert.ok(r, `Failed to parse engineering-suffix normal dimension: ${tsText}`);
    assert.equal(r.dimension.sourceKind, expKind, `${tsText} must be normal (${expKind}), not gdt`);
    assert.equal(r.dimension.nominal, expNom, `Wrong nominal for ${tsText}`);
    assert.equal(r.dimension.featureSymbol, expFeat, `Wrong featureSymbol for ${tsText}`);
  }
  assert.equal(parseDimensionText("(1) FOR THE PURPOSES OF GEOMETRIC TOLERANCING", newStd), null);
  assert.equal(parseDimensionText("12. PART MUST BE PACKED", newStd), null);

  // Real PDF-lib -> PDF.js 6.5.438 test mimicking SolidWorks batched PDF output (Images 1, 2 & 3!)
  const { pushGraphicsState, popGraphicsState, moveTo, lineTo, stroke, setStrokingColor } = await import("pdf-lib");
  const swPdf = await PDFDocument.create();
  const swPage = swPdf.addPage([1190, 842]);
  const swFont = await swPdf.embedFont(StandardFonts.Helvetica);
  const swH = 842;
  const pdfY = (vy: number) => swH - vy;

  // Build ONE GIANT batched PDF path spanning the entire page (> 800pt wide, testing batched subpath splitting!)
  // containing:
  //  - A page border line across 40..1150
  //  - Image 1: Compact 9.5pt-tall Position frame | ⌖ | Ø 0.00 | A | at (400, 120) with vector ⌖ (1pt inset!) & vector Ø
  //  - Image 3: Inline GD&T frames inside NOTES: (6) [⌓ | 1.0 | A | B | C] & (8) [⌖ | Ø 1.0 | A | B | C]
  const batchedOps = [pushGraphicsState(), setStrokingColor(rgb(0, 0, 0))];
  const addBatchedSeg = (ax: number, ay: number, bx: number, by: number) => {
    batchedOps.push(moveTo(ax, pdfY(ay)), lineTo(bx, pdfY(by)));
  };
  // Giant page border spanning 1110pt so outer constructPath minMax > 360!
  addBatchedSeg(40, 30, 1150, 30);
  addBatchedSeg(40, 810, 1150, 810);

  // Helper to append a compact GD&T frame with vector symbol + optional vector Ø in Compartment 1
  const addCompactGdtFrame = (
    fx: number,
    fy: number,
    fh: number,
    w0: number,
    w1: number,
    datums: string[],
    sym: GdtSymbolChar,
    valText: string,
    withVecDiam: boolean,
  ) => {
    const dw = fh * 0.95;
    const totalW = w0 + w1 + datums.length * dw;
    addBatchedSeg(fx, fy, fx + totalW, fy);
    addBatchedSeg(fx, fy + fh, fx + totalW, fy + fh);
    addBatchedSeg(fx, fy, fx, fy + fh);
    addBatchedSeg(fx + w0, fy, fx + w0, fy + fh);
    addBatchedSeg(fx + w0 + w1, fy, fx + w0 + w1, fy + fh);
    for (let di = 1; di <= datums.length; di++) {
      addBatchedSeg(fx + w0 + w1 + di * dw, fy, fx + w0 + w1 + di * dw, fy + fh);
    }
    // Draw symbol inside comp0 (scaled to fh - 2, so crosshair is only 1.0pt inset from top & bottom!)
    const pad = 1.0;
    const scaleS = (fh - pad * 2) / 10.4;
    for (const [sx1, sy1, sx2, sy2] of primaryStrokeBySym.get(sym)!) {
      addBatchedSeg(
        fx + pad + (sx1 - 1.8) * scaleS,
        fy + pad + (sy1 - 1.8) * scaleS,
        fx + pad + (sx2 - 1.8) * scaleS,
        fy + pad + (sy2 - 1.8) * scaleS,
      );
    }
    if (withVecDiam) {
      // Draw vector Ø (circle + diagonal slash) in left side of Compartment 1
      const dCx = fx + w0 + fh * 0.45;
      const dCy = fy + fh * 0.5;
      const dR = fh * 0.25;
      for (const [cx1, cy1, cx2, cy2] of makeCircle(dCx, dCy, dR, 20)) {
        addBatchedSeg(cx1, cy1, cx2, cy2);
      }
      addBatchedSeg(dCx - dR * 0.78, dCy + dR * 1.35, dCx + dR * 0.78, dCy - dR * 1.35);
    }
    swPage.drawText(valText, {
      x: fx + w0 + (withVecDiam ? fh * 0.85 : 3),
      y: pdfY(fy + fh - 2.2),
      size: fh * 0.65,
      font: swFont,
    });
    datums.forEach((d, idx) => {
      swPage.drawText(d, {
        x: fx + w0 + w1 + idx * dw + 2.5,
        y: pdfY(fy + fh - 2.2),
        size: fh * 0.65,
        font: swFont,
      });
    });
  };

  // Image 1: Compact 9.5pt Position frame | ⌖ | Ø 0.00 | A | in main drawing area!
  addCompactGdtFrame(400, 120, 9.5, 9.5, 28, ["A"], "⌖", "0.00", true);
  // Image 2: "13.25 T.S." split into "13.25" + "T.S." spans in main drawing area!
  swPage.drawText("13.25", { x: 400, y: pdfY(200), size: 9, font: swFont });
  swPage.drawText("T.S.", { x: 426, y: pdfY(200), size: 9, font: swFont });

  // Image 3: Two-column English NOTES: + NOTES CONT.: at bottom of drawing
  swPage.drawText("NOTES:", { x: 50, y: pdfY(600), size: 8, font: swFont });
  swPage.drawText("(1)", { x: 50, y: pdfY(612), size: 8, font: swFont });
  swPage.drawText("FOR THE PURPOSES OF GEOMETRIC TOLERANCING, ALL DIMENSIONAL", { x: 63, y: pdfY(612), size: 8, font: swFont });
  swPage.drawText("(2)", { x: 50, y: pdfY(624), size: 8, font: swFont });
  swPage.drawText("3D CAD MODEL CONSIDERED AS MASTER SOURCE FOR PRODUCT DEFINITION,", { x: 63, y: pdfY(624), size: 8, font: swFont });
  swPage.drawText("(6)", { x: 50, y: pdfY(638), size: 8, font: swFont });
  swPage.drawText("UNLESS OTHERWISE SPECIFIED ALL SURFACE TOLERANCE:", { x: 63, y: pdfY(638), size: 8, font: swFont });
  addCompactGdtFrame(295, 630, 10, 10, 22, ["A", "B", "C"], "⌓", "1.0", false);
  swPage.drawText("(8)", { x: 50, y: pdfY(654), size: 8, font: swFont });
  swPage.drawText("UNLESS OTHERWISE SPECIFIED ALL CIRCULAR AND CYLINDRICAL FEATURES OF", { x: 63, y: pdfY(654), size: 8, font: swFont });
  swPage.drawText("SIZE:", { x: 63, y: pdfY(666), size: 8, font: swFont });
  addCompactGdtFrame(92, 658, 10, 10, 28, ["A", "B", "C"], "⌖", "1.0", true);

  swPage.drawText("NOTES CONT.:", { x: 460, y: pdfY(600), size: 8, font: swFont });
  swPage.drawText("(10)", { x: 460, y: pdfY(612), size: 8, font: swFont });
  swPage.drawText("DEVIATIONS FROM ACCEPTABLE PART TOLERANCES SHALL BE APPROVED BY", { x: 478, y: pdfY(612), size: 8, font: swFont });
  swPage.drawText("(12)", { x: 460, y: pdfY(624), size: 8, font: swFont });
  swPage.drawText("PART MUST BE PACKED IN A MANNER WHICH PREVENTS DISTORTION DURING", { x: 478, y: pdfY(624), size: 8, font: swFont });
  swPage.drawText("(15)", { x: 460, y: pdfY(636), size: 8, font: swFont });
  swPage.drawText("CURRENT CARRYING METAL MUST HAVE BARE SURFACE FINISH, NO ADDITIONAL", { x: 478, y: pdfY(636), size: 8, font: swFont });

  batchedOps.push(stroke(), popGraphicsState());
  swPage.pushOperators(...batchedOps);

  const swPdfBytes = await swPdf.save();
  const swTask = pdfjs.getDocument({ data: swPdfBytes, useSystemFonts: false, disableFontFace: true });
  const swLoaded = await swTask.promise;
  const swLoadedPage = await swLoaded.getPage(1);
  const swAnalysis = await analyzePdfPageVector(swLoadedPage, 1, newStd);
  await swTask.destroy();

  const swAuto = swAnalysis.autoCandidates;
  assert.equal(
    swAuto.length,
    2,
    `Expected ONLY the 2 main drawing dimensions (⌖ Ø0.00 A & 13.25 T.S.) with ALL NOTES items excluded, got ${swAuto.length}: ${swAuto.map((c) => c.rawText).join(" | ")}`,
  );
  const pos000 = swAuto.find((c) => c.dimension.sourceKind === "gdt");
  assert.ok(pos000, "Compact 9.5pt batched-path Position frame | ⌖ | Ø 0.00 | A | must be recognized");
  assert.equal(pos000.dimension.gdtSymbol, "⌖", "Must classify as Position (⌖)");
  assert.equal(pos000.dimension.gdtDiameterZone, true, "Must detect vector-drawn Ø inside Compartment 1");
  assert.equal(pos000.dimension.nominal, 0, "Position nominal must be 0");
  assert.equal(pos000.dimension.gdtDatum, "A", "Position datum must be A");

  const ts1325 = swAuto.find((c) => c.dimension.nominal === 13.25);
  assert.ok(ts1325, "13.25 T.S. must be recognized as normal dimension");
  assert.equal(ts1325.dimension.sourceKind, "standard", "13.25 T.S. must classify as normal standard dimension");

  // 9p. SolidWorks 100% recognition & compact aligned balloon layout regression suite
  // (Vector Ø prefix + stacked tol + THRU, vector ( ) parens, English title block exclusion,
  // tight NOTES: top / NOTES CONT.: column boundaries, angular stacked tolerances, aligned ordinate layout)
  const sw2Pdf = await PDFDocument.create();
  const sw2Page = sw2Pdf.addPage([1190, 842]);
  const sw2Font = await sw2Pdf.embedFont(StandardFonts.Helvetica);
  const sw2Ops = [pushGraphicsState(), setStrokingColor(rgb(0, 0, 0))];
  const addSw2Seg = (ax: number, ay: number, bx: number, by: number) => {
    sw2Ops.push(moveTo(ax, pdfY(ay)), lineTo(bx, pdfY(by)));
  };

  // (a) Vector-drawn Ø directly left of "11.00" + stacked "+0.08" / "0.00" + trailing "THRU"
  for (const [cx1, cy1, cx2, cy2] of makeCircle(206, 125.5, 4.2, 24)) addSw2Seg(cx1, cy1, cx2, cy2);
  addSw2Seg(203, 131.5, 209, 119.5);
  sw2Page.drawText("11.00", { x: 213, y: pdfY(130), size: 12, font: sw2Font });
  sw2Page.drawText("+0.08", { x: 245, y: pdfY(123), size: 10, font: sw2Font });
  sw2Page.drawText("0.00", { x: 249, y: pdfY(135), size: 10, font: sw2Font });
  sw2Page.drawText("THRU", { x: 274, y: pdfY(130), size: 12, font: sw2Font });

  // (b) Vector-drawn reference parentheses "( 268.00 )" around "268.00" (continuous polylines like SolidWorks)
  sw2Page.drawText("268.00", { x: 450, y: pdfY(300), size: 12, font: sw2Font });
  sw2Ops.push(moveTo(447.5, pdfY(288.5)));
  for (let s = 1; s <= 6; s++) {
    const t = -1 + (2 * s) / 6;
    sw2Ops.push(lineTo(447.5 - (1 - t * t) * 1.8, pdfY(295.5 + t * 7)));
  }
  sw2Ops.push(moveTo(489.5, pdfY(288.5)));
  for (let s = 1; s <= 6; s++) {
    const t = -1 + (2 * s) / 6;
    sw2Ops.push(lineTo(489.5 + (1 - t * t) * 1.8, pdfY(295.5 + t * 7)));
  }

  // (c) Split-sign angular stacked tolerances: "89°" + "+" + "1.0°" / "- " + ".0°"
  sw2Page.drawText("89°", { x: 640, y: pdfY(180), size: 12, font: sw2Font });
  sw2Page.drawText("+", { x: 660, y: pdfY(173), size: 10, font: sw2Font });
  sw2Page.drawText("1.0°", { x: 667, y: pdfY(173), size: 10, font: sw2Font });
  sw2Page.drawText("- ", { x: 661, y: pdfY(185), size: 10, font: sw2Font });
  sw2Page.drawText(".0°", { x: 667, y: pdfY(185), size: 10, font: sw2Font });

  // (d) Dimension "176.94" sitting directly above "NOTES:" (must NOT be swallowed!)
  sw2Page.drawText("176.94", { x: 200, y: pdfY(590), size: 11, font: sw2Font });
  sw2Page.drawText("NOTES:", { x: 40, y: pdfY(603), size: 10, font: sw2Font });
  sw2Page.drawText("(1) FOR THE PURPOSES OF GEOMETRIC TOLERANCING, ALL DIMENSIONAL", { x: 52, y: pdfY(617), size: 10, font: sw2Font });
  sw2Page.drawText("(2) 3D CAD MODEL CONSIDERED AS MASTER SOURCE FOR PRODUCT DEFINITION,", { x: 52, y: pdfY(631), size: 10, font: sw2Font });

  // (e) "NOTES CONT.:" on middle column + unrelated bottom-right view with "1.86" & "176.94" + "FLAT PATTERN..."
  sw2Page.drawText("NOTES CONT.:", { x: 400, y: pdfY(603), size: 10, font: sw2Font });
  sw2Page.drawText("(10) DEVIATIONS FROM ACCEPTABLE PART TOLERANCES SHALL BE APPROVED BY", { x: 414, y: pdfY(617), size: 10, font: sw2Font });
  sw2Page.drawText("(12) PART MUST BE PACKED IN A MANNER WHICH PREVENTS DISTORTION", { x: 414, y: pdfY(631), size: 10, font: sw2Font });
  sw2Page.drawText("1.86", { x: 1010, y: pdfY(650), size: 11, font: sw2Font });
  sw2Page.drawText("176.94", { x: 960, y: pdfY(675), size: 11, font: sw2Font });
  sw2Page.drawText("FLAT PATTERN, ALL DIMENSIONS ARE REFERENCE ONLY", { x: 890, y: pdfY(705), size: 10, font: sw2Font });

  // (f) English ASME Title Block in bottom-right corner with 0.10 / 0.25 / 27.950 (must ALL be excluded!)
  sw2Page.drawText("INTERPRET THIS DRAWING PER ASME Y14.5-2018", { x: 880, y: pdfY(760), size: 6, font: sw2Font });
  sw2Page.drawText("ALL UNITS ARE MM", { x: 840, y: pdfY(775), size: 6, font: sw2Font });
  sw2Page.drawText("TOLERANCES EXCEPT AS NOTED", { x: 840, y: pdfY(785), size: 6, font: sw2Font });
  sw2Page.drawText("PART NUMBER:", { x: 1020, y: pdfY(800), size: 6, font: sw2Font });
  sw2Page.drawText("VOLUME:", { x: 890, y: pdfY(805), size: 6, font: sw2Font });
  sw2Page.drawText("DO NOT SCALE DRAWING!", { x: 940, y: pdfY(820), size: 6, font: sw2Font });
  sw2Page.drawText("0.25", { x: 850, y: pdfY(810), size: 6, font: sw2Font });
  sw2Page.drawText("0.10", { x: 850, y: pdfY(820), size: 6, font: sw2Font });
  sw2Page.drawText("27.950", { x: 890, y: pdfY(820), size: 6, font: sw2Font });

  sw2Ops.push(stroke(), popGraphicsState());
  sw2Page.pushOperators(...sw2Ops);

  const sw2Bytes = await sw2Pdf.save();
  const sw2Task = pdfjs.getDocument({ data: sw2Bytes, useSystemFonts: false, disableFontFace: true });
  const sw2Doc = await sw2Task.promise;
  const sw2LoadedPage = await sw2Doc.getPage(1);
  const sw2Analysis = await analyzePdfPageVector(sw2LoadedPage, 1, newStd);
  await sw2Task.destroy();

  const sw2Auto = sw2Analysis.autoCandidates;
  assert.equal(
    sw2Auto.length,
    6,
    `Expected all 6 real dimensions (Ø11.00, (268.00), 89°+1/-0, 176.94, 1.86, 176.94) and 0 title-block/notes false positives, got ${sw2Auto.length}: ${sw2Auto.map((c) => c.rawText).join(" | ")}`,
  );
  const hole11 = sw2Auto.find((c) => c.dimension.nominal === 11);
  assert.ok(hole11, "Ø11.00 +0.08/0.00 THRU must be recognized");
  assert.equal(hole11.dimension.featureSymbol, "Ø", "Vector-drawn Ø left of 11.00 must be recognized as Ø");
  assert.equal(hole11.dimension.tolPlus, 0.08);
  assert.equal(hole11.dimension.tolMinus, 0);
  assert.ok(hole11.highlightBbox.x <= 203, "highlightBbox for Ø11.00 must expand left to include vector Ø");
  assert.ok(hole11.fullBbox.x + hole11.fullBbox.width >= 295, "fullBbox for Ø11.00 THRU must cover trailing THRU");

  const ref268 = sw2Auto.find((c) => c.dimension.nominal === 268);
  assert.ok(ref268, "(268.00) must be recognized");
  assert.ok(ref268.highlightBbox.x <= 447 && ref268.highlightBbox.x + ref268.highlightBbox.width >= 490, "Vector ( ) parens around 268.00 must be wrapped in bbox");

  const ang89 = sw2Auto.find((c) => c.dimension.nominal === 89);
  assert.ok(ang89, "89° +1.0°/-.0° must be recognized");
  assert.equal(ang89.dimension.sourceKind, "explicit", "89° +1.0°/-.0° must parse as explicit tolerance");
  assert.equal(ang89.dimension.tolPlus, 1);
  assert.equal(ang89.dimension.tolMinus, 0);

  assert.equal(sw2Auto.filter((c) => c.dimension.nominal === 176.94).length, 2, "Both 176.94 dimensions (above NOTES: and beside NOTES CONT.:) must be preserved");
  assert.ok(sw2Auto.some((c) => c.dimension.nominal === 1.86), "Bottom-right 1.86 must NOT be swallowed by NOTES CONT.:");

  // Compact aligned ordinate-row & vertical-stack balloon layout test (SANCO Page 2 geometry!)
  const ordSpans: VectorTextSpan[] = [];
  // Top row: 10 vertical dims spaced 25pt apart at y=90..111 (above part body y=118..215)
  for (let i = 0; i < 10; i++) {
    const x = 180 + i * 25;
    ordSpans.push({
      str: `${(60.3 + i * 87).toFixed(1)}`,
      ox: x + 7.5,
      oy: 111,
      ux: 0,
      uy: -1,
      vx: -1,
      vy: 0,
      orientation: 270,
      advance: 21,
      fontHeight: 8.6,
      bbox: { x, y: 90, width: 9, height: 21 },
    });
  }
  // Bottom row: 10 vertical dims spaced 25pt apart at y=223..244 (below part body)
  for (let i = 0; i < 10; i++) {
    const x = 180 + i * 25;
    ordSpans.push({
      str: `${(17.7 + i * 87).toFixed(1)}`,
      ox: x + 7.5,
      oy: 244,
      ux: 0,
      uy: -1,
      vx: -1,
      vy: 0,
      orientation: 270,
      advance: 21,
      fontHeight: 8.6,
      bbox: { x, y: 223, width: 9, height: 21 },
    });
  }
  // Left vertical stack: 5 tightly stacked horizontal dims at x=138..155, y=95..147
  for (let i = 0; i < 5; i++) {
    const y = 95 + i * 12.5;
    ordSpans.push({
      str: `${(10.5 + i * 7.2).toFixed(1)}`,
      ox: 138,
      oy: y + 7.5,
      ux: 1,
      uy: 0,
      vx: 0,
      vy: -1,
      orientation: 0,
      advance: 17,
      fontHeight: 8.6,
      bbox: { x: 138, y, width: 17, height: 9 },
    });
  }
  const ordCands = buildVectorDimensionCandidates(2, 595, 421, ordSpans, [], newStd);
  // Build synthetic inkGrid filling the part body rectangle (x=172..440, y=118..216)
  const cellSize = 6;
  const cols = Math.ceil(595 / cellSize);
  const rows = Math.ceil(421 / cellSize);
  const counts = new Uint8Array(cols * rows);
  for (let r = Math.floor(118 / cellSize); r <= Math.floor(216 / cellSize); r++) {
    for (let c = Math.floor(172 / cellSize); c <= Math.floor(440 / cellSize); c++) {
      counts[r * cols + c] = 12;
    }
  }
  const ordMarkers = buildAutoBalloonMarkers(
    ordCands,
    595,
    421,
    { ...DEFAULT_STYLE, size: 14 },
    1,
    [],
    () => `ord-${Math.random()}`,
    { reserveTagSpace: false, inkGrid: { cellSize, cols, rows, counts } },
  );
  assert.equal(ordMarkers.length, 25);
  const topMarkers = ordMarkers.filter((m) => m.dimension!.bbox!.height > 15 && m.dimension!.bbox!.y < 120);
  const botMarkers = ordMarkers.filter((m) => m.dimension!.bbox!.height > 15 && m.dimension!.bbox!.y > 200);
  const leftMarkers = ordMarkers.filter((m) => m.dimension!.bbox!.width > 12);
  assert.equal(topMarkers.length, 10);
  assert.equal(botMarkers.length, 10);
  assert.equal(leftMarkers.length, 5);
  // Every top ordinate balloon must sit strictly UP on ONE aligned rail (ZERO zigzagging into part body!)
  assert.ok(topMarkers.every((m) => m.y < m.dimension!.bbox!.y), "All top ordinate balloons must align UP outside part body");
  assert.ok(new Set(topMarkers.map((m) => Math.round(m.y))).size === 1, "All top ordinate balloons must share ONE clean horizontal rail");
  // Every bottom ordinate balloon must sit strictly DN on ONE aligned rail
  assert.ok(botMarkers.every((m) => m.y > m.dimension!.bbox!.y + m.dimension!.bbox!.height), "All bottom ordinate balloons must align DN outside part body");
  assert.ok(new Set(botMarkers.map((m) => Math.round(m.y))).size === 1, "All bottom ordinate balloons must share ONE clean horizontal rail");
  // Every left-stack balloon must sit strictly LT outside the part body with compact leaders
  assert.ok(leftMarkers.every((m) => m.x < m.dimension!.bbox!.x), "All left-stack balloons must sit cleanly to the LEFT outside part body");
  for (let i = 0; i < ordMarkers.length; i++) {
    const seg = computeLeaderLineSegment(ordMarkers[i].x, ordMarkers[i].y, ordMarkers[i].size / 2, ordMarkers[i].dimension!.bbox!);
    if (seg) {
      const len = Math.hypot(seg.x2 - seg.x1, seg.y2 - seg.y1);
      assert.ok(len <= ordMarkers[i].size * 1.9, `Ordinate layout leader #${ordMarkers[i].number} must stay compact (got ${len.toFixed(1)})`);
    }
    for (let j = i + 1; j < ordMarkers.length; j++) {
      const d = Math.hypot(ordMarkers[i].x - ordMarkers[j].x, ordMarkers[i].y - ordMarkers[j].y);
      assert.ok(d >= ordMarkers[i].size + 0.5, `Ordinate balloons #${i + 1} and #${j + 1} must not overlap`);
    }
  }

  // 9q. SolidWorks/CAD Chinese TrueType (SimSun/FangSong) vector-drawn ± recovery, Chinese prefixes,
  // multi-row Revision History & Legend Table exclusion, and Key Dimension Recognition Edition (【3】/▽/▼)
  // (a) Parser support for 【3】 / [3] / ［3］ / ▽ / ▼ & Chinese engineering callout prefixes
  const keyBracket1 = parseDimensionText("【3】41±0.25", newStd);
  assert.ok(keyBracket1 && keyBracket1.dimension.nominal === 41 && keyBracket1.dimension.tolPlus === 0.25 && keyBracket1.dimension.tolMinus === 0.25);
  assert.equal(keyBracket1.dimension.prefixTag, "【3】");
  assert.equal(classifyKeySymbolPrefix(keyBracket1.dimension.prefixTag), "bracket");
  assert.equal(isKeyDimension(keyBracket1.dimension), true);

  const keySc = parseDimensionText("▽71±0.3", newStd);
  assert.ok(keySc && keySc.dimension.nominal === 71 && keySc.dimension.tolPlus === 0.3 && keySc.dimension.prefixTag === "▽");
  assert.equal(classifyKeySymbolPrefix(keySc.dimension.prefixTag), "sc");

  const keyCc = parseDimensionText("▼12.5±0.05", newStd);
  assert.ok(keyCc && keyCc.dimension.nominal === 12.5 && keyCc.dimension.tolPlus === 0.05 && keyCc.dimension.prefixTag === "▼");
  assert.equal(classifyKeySymbolPrefix(keyCc.dimension.prefixTag), "cc");

  const thinCallout = parseDimensionText("减薄至1.50", newStd);
  assert.ok(thinCallout && thinCallout.dimension.nominal === 1.5 && thinCallout.dimension.tolPlus === 0.1 && thinCallout.dimension.sourceKind === "standard");
  const thinKeyCallout = parseDimensionText("▽减薄至1.50±0.05", newStd);
  assert.ok(thinKeyCallout && thinKeyCallout.dimension.nominal === 1.5 && thinKeyCallout.dimension.tolPlus === 0.05 && thinKeyCallout.dimension.prefixTag === "▽");
  const wallCallout = parseDimensionText("壁厚2.5", newStd);
  assert.ok(wallCallout && wallCallout.dimension.nominal === 2.5);
  const filletCallout = parseDimensionText("圆角R2", newStd);
  assert.ok(filletCallout && filletCallout.dimension.nominal === 2 && filletCallout.dimension.featureSymbol === "R");

  // Zero-padded revision/table serials & dot-separated stamp dates must be rejected
  assert.equal(parseDimensionText("02", newStd), null, "Zero-padded revision code '02' must NOT parse as dimension");
  assert.equal(parseDimensionText("03", newStd), null, "Zero-padded revision code '03' must NOT parse as dimension");
  assert.equal(parseDimensionText("2027.06.12", newStd), null, "Dot-separated stamp date must NOT parse as dimension");
  assert.equal(parseDimensionText("▼1、材质：AL 1060 O态 ，厚度2.5mm", newStd), null, "Key-prefixed note bullet must NOT parse as dimension");

  // (b) Vector & Raster ▽ / ▼ key-triangle geometry classifiers (strictly distinct from arrowheads and open-top 'V')
  const hollowDownTriSegs: SimpleSegment[] = [[0, 0, 8, 0], [8, 0, 4, 7], [4, 7, 0, 0]];
  const elongatedArrowSegs: SimpleSegment[] = [[0, 0, 9, 1.3], [9, 1.3, 0, 2.6], [0, 2.6, 0, 0]];
  assert.equal(classifyVectorGlyphKeyTriangle(hollowDownTriSegs, false, 0), "▽");
  assert.equal(classifyVectorGlyphKeyTriangle(hollowDownTriSegs, true, 0), "▼");
  assert.equal(classifyVectorGlyphKeyTriangle(elongatedArrowSegs, true, 0), null, "Elongated CAD arrowhead must NOT classify as ▼");
  // Rotated 270° (vertical CAD text) downward triangle
  const hollowDownTri270: SimpleSegment[] = hollowDownTriSegs.map(([x1, y1, x2, y2]) => [y1, -x1, y2, -x2]);
  assert.equal(classifyVectorGlyphKeyTriangle(hollowDownTri270, false, 270), "▽");

  // Raster leading ▽ (hollow), ▼ (filled), vs open-top 'V' (must NOT trigger!)
  const mkKeyTriCrop = (kind: "hollow" | "filled" | "letterV") => {
    const img = mkRgba(72, 32);
    if (kind === "hollow") {
      drawRasterSeg(img, 6, 6, 26, 6, 1.0);
      drawRasterSeg(img, 26, 6, 16, 25, 1.0);
      drawRasterSeg(img, 16, 25, 6, 6, 1.0);
    } else if (kind === "filled") {
      for (let y = 6; y <= 25; y++) {
        const t = (y - 6) / 19;
        const half = 10 * (1 - t);
        for (let x = Math.round(16 - half); x <= Math.round(16 + half); x++) setPx(img, x, y, 10, 10, 10);
      }
    } else {
      // Open-top 'V' (NO top horizontal bar!)
      drawRasterSeg(img, 6, 6, 16, 25, 1.0);
      drawRasterSeg(img, 26, 6, 16, 25, 1.0);
    }
    // Trailing digit ink
    drawRasterSeg(img, 42, 6, 42, 25, 1.1);
    drawRasterSeg(img, 54, 6, 54, 25, 1.1);
    return img;
  };
  assert.equal(detectLeadingKeyTriangleInRgba(mkKeyTriCrop("hollow")), "▽", "Hollow ▽ raster crop must be rescued as ▽");
  assert.equal(detectLeadingKeyTriangleInRgba(mkKeyTriCrop("filled")), "▼", "Solid ▼ raster crop must be rescued as ▼");
  assert.equal(detectLeadingKeyTriangleInRgba(mkKeyTriCrop("letterV")), null, "Open-top letter 'V' must NOT misclassify as ▽");

  // (c) Real PDF-lib -> PDF.js 6.5.438 end-to-end test:
  //     Vector-drawn ± between split spans (both horizontal 0° AND vertical 270°!),
  //     Vector-drawn leading hollow ▽ & filled ▼ triangles,
  //     Multi-row Revision History table extending past 22% page height, and Key Dimension Edition filtering!
  const { degrees: pdfDegrees } = await import("pdf-lib");
  const cadPdf = await PDFDocument.create();
  const cadPage = cadPdf.addPage([842, 595]);
  const cadFont = await cadPdf.embedFont(StandardFonts.Helvetica);
  const cadH = 595;
  const cadPdfY = (vy: number) => cadH - vy;
  const cadOps = [pushGraphicsState(), setStrokingColor(rgb(0, 0, 0))];
  const addCadSeg = (ax: number, ay: number, bx: number, by: number) => {
    cadOps.push(moveTo(ax, cadPdfY(ay)), lineTo(bx, cadPdfY(by)));
  };

  // Multi-row Revision History table extending down to y=140 (> 23% of 595pt!)
  for (const ry of [16, 36, 52, 74, 96, 118, 140]) addCadSeg(16, ry, 316, ry);
  for (const rx of [16, 40, 160, 210, 236, 316]) addCadSeg(rx, 16, rx, 140);
  cadPage.drawText("REVISION HISTORY", { x: 100, y: cadPdfY(30), size: 8, font: cadFont });
  cadPage.drawText("2026/9/7", { x: 164, y: cadPdfY(66), size: 8, font: cadFont });
  cadPage.drawText("1", { x: 218, y: cadPdfY(66), size: 8, font: cadFont });
  cadPage.drawText("2026/11/19", { x: 164, y: cadPdfY(110), size: 8, font: cadFont });
  cadPage.drawText("2", { x: 218, y: cadPdfY(110), size: 8, font: cadFont });
  cadPage.drawText("2026/12/8", { x: 164, y: cadPdfY(132), size: 8, font: cadFont });
  cadPage.drawText("3", { x: 218, y: cadPdfY(132), size: 8, font: cadFont });

  // Horizontal dimension with vector-drawn ▽ + split "41" + vector ± + "0.25"
  addCadSeg(370, 142, 378, 142);
  addCadSeg(378, 142, 374, 150);
  addCadSeg(374, 150, 370, 142);
  cadPage.drawText("41", { x: 382, y: cadPdfY(151), size: 11, font: cadFont });
  // Vector ± in gap x=[397..401]
  addCadSeg(397, 146.5, 401, 146.5);
  addCadSeg(399, 144.5, 399, 148.5);
  addCadSeg(397, 150.3, 401, 150.3);
  cadPage.drawText("0.25", { x: 403, y: cadPdfY(151), size: 11, font: cadFont });

  // Horizontal key dimension with [3] prefix + vector ± ("71±0.3")
  cadPage.drawText("[3]71", { x: 376, y: cadPdfY(274), size: 11, font: cadFont });
  addCadSeg(405, 269.5, 409, 269.5);
  addCadSeg(407, 267.5, 407, 271.5);
  addCadSeg(405, 273.3, 409, 273.3);
  cadPage.drawText("0.3", { x: 411, y: cadPdfY(274), size: 11, font: cadFont });

  // Vertical 270° dimension with vector ±: "4" + [rotated ±] + "0.1"
  cadPage.drawText("4", { x: 328, y: cadPdfY(362), size: 11, font: cadFont, rotate: pdfDegrees(90) });
  // Rotated 270° ± in vertical gap y=[347..351]
  addCadSeg(327.7, 347.0, 327.7, 350.6);
  addCadSeg(322.2, 348.8, 325.9, 348.8);
  addCadSeg(324.0, 347.0, 324.0, 350.6);
  cadPage.drawText("0.1", { x: 328, y: cadPdfY(345), size: 11, font: cadFont, rotate: pdfDegrees(90) });

  // Plain standard dimension "28.50"
  cadPage.drawText("28.50", { x: 260, y: cadPdfY(212), size: 11, font: cadFont });

  cadOps.push(stroke(), popGraphicsState());
  cadPage.pushOperators(...cadOps);

  const cadBytes = await cadPdf.save();
  const cadTask = pdfjs.getDocument({ data: cadBytes, useSystemFonts: false, disableFontFace: true });
  const cadLoaded = await cadTask.promise;
  const cadLoadedPage = await cadLoaded.getPage(1);
  const cadAnalysis = await analyzePdfPageVector(cadLoadedPage, 1, newStd);
  await cadTask.destroy();

  assert.equal(
    cadAnalysis.autoCandidates.length,
    4,
    `Expected all 4 drawing dims (▽41±0.25, [3]71±0.3, 4±0.1, 28.50) and 0 rev-table false positives, got ${cadAnalysis.autoCandidates.length}: ${cadAnalysis.autoCandidates.map((c) => c.rawText).join(" | ")}`,
  );
  const c41 = cadAnalysis.autoCandidates.find((c) => c.dimension.nominal === 41);
  assert.ok(c41 && c41.dimension.tolPlus === 0.25 && c41.dimension.tolMinus === 0.25 && c41.dimension.prefixTag === "▽", "Vector ▽ + vector ± horizontal 41±0.25 must be recognized");
  const c71 = cadAnalysis.autoCandidates.find((c) => c.dimension.nominal === 71);
  assert.ok(c71 && c71.dimension.tolPlus === 0.3 && c71.dimension.prefixTag === "[3]", "[3]71 + vector ± 0.3 must be recognized");
  const c4 = cadAnalysis.autoCandidates.find((c) => c.dimension.nominal === 4);
  assert.ok(c4 && c4.dimension.tolPlus === 0.1 && c4.dimension.tolMinus === 0.1 && c4.orientation === 270, "Vertical 270° 4 + vector ± 0.1 must be recognized");

  // Key Dimension Edition filter checks
  const keyAll = filterKeyDimensionCandidates(cadAnalysis.autoCandidates);
  assert.equal(keyAll.length, 2, "Key Dimension Edition must extract only ▽41±0.25 & [3]71±0.3");
  assert.equal(
    filterKeyDimensionCandidates(cadAnalysis.autoCandidates, { bracket: true, sc: false, cc: false }).length,
    1,
    "Bracket-only key filter must isolate [3]71±0.3",
  );
  assert.equal(
    filterKeyDimensionCandidates(cadAnalysis.autoCandidates, { bracket: false, sc: true, cc: false }).length,
    1,
    "SC-only key filter must isolate ▽41±0.25",
  );
  assert.equal(matchesKeySymbolFilter(keyCc.dimension, { bracket: false, sc: false, cc: true }), true);
  assert.deepEqual(normalizePreferences({}).keySymbolFilter, { bracket: true, sc: true, cc: true });
  assert.deepEqual(
    normalizePreferences({ keySymbolFilter: { bracket: true, sc: false, cc: true } }).keySymbolFilter,
    { bracket: true, sc: false, cc: true },
  );

  // 9r. Top-to-bottom, left-to-right reading order & aligned compact pair/stack balloon layout
  // (a) Adaptive row clustering must NOT break at arbitrary 26pt grid boundaries (y=181 vs y=183)
  //     and must preserve top-to-bottom order for vertically stacked same-column pairs.
  const readingOrderItems = [
    { id: "row1-right", rect: { x: 600, y: 181, width: 30, height: 11 } },
    { id: "row1-left", rect: { x: 120, y: 183, width: 30, height: 11 } },
    { id: "row1-mid", rect: { x: 360, y: 182, width: 30, height: 11 } },
    { id: "stack-bot", rect: { x: 285, y: 249, width: 10, height: 11 } },
    { id: "stack-top", rect: { x: 285, y: 237, width: 10, height: 11 } },
    { id: "top-center", rect: { x: 382, y: 141, width: 44, height: 11 } },
    { id: "bot-right", rect: { x: 445, y: 296, width: 12, height: 14 } },
    { id: "bot-left", rect: { x: 346, y: 296, width: 12, height: 14 } },
  ];
  const readingSorted = sortItemsByReadingOrder(readingOrderItems, (it) => it.rect);
  assert.deepEqual(
    readingSorted.map((it) => it.id),
    [
      "top-center",
      "row1-left",
      "row1-mid",
      "row1-right",
      "stack-top",
      "stack-bot",
      "bot-left",
      "bot-right",
    ],
    "Reading order must sort strictly top-to-bottom visual rows, left-to-right within each row, and top-to-bottom for same-column stacks",
  );

  // (b) Multi-page spatial renumberMarkersByReadingOrder
  const scrambledMarkers: Marker[] = [
    { ...DEFAULT_STYLE, id: "p2-r", page: 2, x: 500, y: 120, number: 1, dimension: { rawText: "50", nominal: 50, tolPlus: 0.25, tolMinus: 0.25, sourceKind: "standard", bbox: { x: 480, y: 115, width: 22, height: 11 } } },
    { ...DEFAULT_STYLE, id: "p1-b", page: 1, x: 450, y: 310, number: 2, dimension: { rawText: "61", nominal: 61, tolPlus: 0.25, tolMinus: 0.25, sourceKind: "standard", bbox: { x: 445, y: 296, width: 12, height: 14 } } },
    { ...DEFAULT_STYLE, id: "p1-tr", page: 1, x: 610, y: 181, number: 3, dimension: { rawText: "29", nominal: 29, tolPlus: 0.2, tolMinus: 0.2, sourceKind: "standard", bbox: { x: 600, y: 181, width: 20, height: 11 } } },
    { ...DEFAULT_STYLE, id: "p1-tl", page: 1, x: 130, y: 183, number: 4, dimension: { rawText: "28.5", nominal: 28.5, tolPlus: 0.2, tolMinus: 0.2, sourceKind: "standard", bbox: { x: 120, y: 183, width: 25, height: 11 } } },
    { ...DEFAULT_STYLE, id: "p2-l", page: 2, x: 110, y: 122, number: 5, dimension: { rawText: "10", nominal: 10, tolPlus: 0.2, tolMinus: 0.2, sourceKind: "standard", bbox: { x: 100, y: 117, width: 18, height: 11 } } },
  ];
  const spatialRenumbered = renumberMarkersByReadingOrder(scrambledMarkers, 1);
  const numOf = (id: string) => spatialRenumbered.items.find((m) => m.id === id)!.number;
  assert.deepEqual(
    [numOf("p1-tl"), numOf("p1-tr"), numOf("p1-b"), numOf("p2-l"), numOf("p2-r")],
    [1, 2, 3, 4, 5],
    "Spatial renumbering must number page 1 then page 2 strictly top-to-bottom, left-to-right",
  );

  // (c) Aligned 2-item vertical stack (7, 5) & 2-item horizontal row (12, 61):
  //     Zero zigzagging, centered alignment, and shared horizontal rail
  const pairSpans: VectorTextSpan[] = [
    { str: "7", ox: 286, oy: 247, ux: 1, uy: 0, vx: 0, vy: -1, orientation: 0, advance: 6, fontHeight: 10, bbox: { x: 285.2, y: 236.9, width: 8.6, height: 11.1 } },
    { str: "5", ox: 286, oy: 259, ux: 1, uy: 0, vx: 0, vy: -1, orientation: 0, advance: 6, fontHeight: 10, bbox: { x: 285.2, y: 248.8, width: 8.6, height: 11.1 } },
    { str: "12", ox: 356, oy: 310, ux: 0, uy: -1, vx: -1, vy: 0, orientation: 270, advance: 12, fontHeight: 10, bbox: { x: 346.4, y: 296.2, width: 11.6, height: 14.3 } },
    { str: "61", ox: 454, oy: 310, ux: 0, uy: -1, vx: -1, vy: 0, orientation: 270, advance: 12, fontHeight: 10, bbox: { x: 444.6, y: 296.2, width: 11.6, height: 14.3 } },
  ];
  const pairCands = buildVectorDimensionCandidates(1, 842, 595, pairSpans, [], newStd);
  const pairPlaced = buildAutoBalloonMarkers(
    pairCands,
    842,
    595,
    { ...DEFAULT_STYLE, size: 14 },
    1,
    [],
    () => `pair-${Math.random()}`,
  );
  assert.equal(pairPlaced.length, 4);
  assert.deepEqual(
    pairPlaced.map((m) => m.dimension?.nominal),
    [7, 5, 12, 61],
    "Paired stack & row must be numbered strictly top-to-bottom, left-to-right: 7 -> 5 -> 12 -> 61",
  );
  const [m7, m5, m12, m61] = pairPlaced;
  assert.ok(m7.x < m7.dimension!.bbox!.x && m5.x < m5.dimension!.bbox!.x, "Stacked pair (7, 5) must both stay aligned on the LEFT without zigzagging");
  assert.ok(Math.abs(m12.y - m61.y) < 0.2, `Aligned horizontal pair (12, 61) must share ONE level rail (got y=${m12.y} vs ${m61.y})`);
  assert.ok(Math.hypot(m7.x - m5.x, m7.y - m5.y) >= 14.5, "Stacked pair (7, 5) balloons must not overlap");

  // 9s. Same-height stacked tolerances (2*Ø4.5 +0.1 -0.25), OCR combined stacked order (+0.1 2*Ø4.5-0.25),
  //     tight dark-ink crop trimming, and manual non-numeric callout formatting ("刻章区域")
  const sameHeightTolSpans: VectorTextSpan[] = [
    { str: "2*Ø4.5", ox: 74.6, oy: 684.4, ux: 1, uy: 0, vx: 0, vy: -1, orientation: 0, advance: 73.5, fontHeight: 22.5, bbox: { x: 74.6, y: 664.1, width: 73.5, height: 22.5 } },
    { str: "+0.1", ox: 145.4, oy: 661.1, ux: 1, uy: 0, vx: 0, vy: -1, orientation: 0, advance: 48.5, fontHeight: 22.5, bbox: { x: 145.4, y: 640.8, width: 48.5, height: 22.5 } },
    { str: "-0.25", ox: 146.5, oy: 684.4, ux: 1, uy: 0, vx: 0, vy: -1, orientation: 0, advance: 54.7, fontHeight: 22.5, bbox: { x: 146.5, y: 664.1, width: 54.7, height: 22.5 } },
  ];
  const sameHeightCands = buildVectorDimensionCandidates(2, 1191, 842, sameHeightTolSpans, [], newStd);
  assert.equal(sameHeightCands.length, 1, "Same-height stacked tolerance 2*Ø4.5 +0.1 -0.25 must cluster into 1 candidate");
  assert.equal(sameHeightCands[0].dimension.nominal, 4.5);
  assert.equal(sameHeightCands[0].dimension.tolPlus, 0.1);
  assert.equal(sameHeightCands[0].dimension.tolMinus, 0.25);
  assert.equal(sameHeightCands[0].dimension.featureSymbol, "Ø");

  // Half-attached OCR fused case ("2*Ø4.5-0.25" + "+0.1" above it)
  const ocrHalfStacked = ocrBoxesToTextSpans([
    { text: "+0.1", bbox: { x: 145.4, y: 641.1, width: 48.5, height: 22.5 }, angleDeg: 0 },
    { text: "2*Ø4.5-0.25", bbox: { x: 74.6, y: 664.4, width: 126.6, height: 22.5 }, angleDeg: 0 },
  ]);
  const ocrHalfCands = buildVectorDimensionCandidates(2, 1191, 842, ocrHalfStacked, [], newStd);
  assert.equal(ocrHalfCands.length, 1, "Half-attached OCR stacked tolerance must pair cleanly");
  assert.equal(ocrHalfCands[0].dimension.nominal, 4.5);
  assert.equal(ocrHalfCands[0].dimension.tolPlus, 0.1);
  assert.equal(ocrHalfCands[0].dimension.tolMinus, 0.25);

  // Top-to-bottom combined raw string fallback ("+0.1 2*Ø4.5-0.25")
  const reorderedParsed = parseDimensionText("+0.1 2*Ø4.5-0.25", newStd);
  assert.ok(
    reorderedParsed &&
      reorderedParsed.dimension.nominal === 4.5 &&
      reorderedParsed.dimension.tolPlus === 0.1 &&
      reorderedParsed.dimension.tolMinus === 0.25,
    "Top-to-bottom combined stacked tolerance '+0.1 2*Ø4.5-0.25' must parse cleanly",
  );

  // Manual text callout formatting (e.g. boxed "刻章区域")
  const manualCalloutParts = formatDimensionParts({
    rawText: "刻章区域",
    nominal: null,
    tolPlus: null,
    tolMinus: null,
    sourceKind: "manual",
  });
  assert.equal(manualCalloutParts.nominalText, "刻章区域");
  assert.equal(manualCalloutParts.valueText, "刻章区域");

  // findDarkInkBounds tight trimming on loose crop
  const looseImg = mkRgba(200, 160);
  for (let y = 70; y < 86; y++) {
    for (let x = 60; x < 120; x++) {
      setPx(looseImg, x, y, 20, 20, 20);
    }
  }
  const tightInk = findDarkInkBounds(looseImg);
  assert.deepEqual(tightInk, { x: 60, y: 70, width: 60, height: 16 });

  console.log("✅ PDF Balloon Phase 1, Phase 2, GD&T 14-Symbol / Ø / R / T.S. / NOTES / Vector-± / Key-Dimension / Reading-Order / Region-OCR passed");

  // 16. Stock In/Out Ledger (物资出入库记录表) registry, engine, validation & Excel roundtrip audit
  const stockTool = getWorkbenchToolById("stock-ledger");
  assert.ok(
    stockTool &&
      stockTool.status === "ready" &&
      stockTool.keepAlive &&
      stockTool.category === "inventory" &&
      typeof stockTool.load === "function",
    "stock-ledger tool should be registered as ready under inventory category"
  );

  const fixedNow = new Date(2026, 11, 25, 10, 30, 0); // 2026-12-25 10:30
  let sState = createEmptyLedgerState();

  // Reject stock-out for non-existent item & missing recipient
  const badOutUnknown = registerTransaction(
    sState,
    { itemName: "未知耗材", type: "out", quantity: 2, recipient: "张工" },
    fixedNow
  );
  assert.equal(badOutUnknown.ok, false, "Stock-out of unknown item must fail");

  // Auto-create item on stock-in
  const in1 = registerTransaction(
    sState,
    {
      itemName: "数显卡尺电池",
      spec: "SR44",
      unit: "粒",
      type: "in",
      quantity: 20,
      recipient: "林库管",
      department: "计量实验室",
      occurredAt: "2026-12-20 09:00",
      note: "首批入库",
    },
    fixedNow
  );
  assert.equal(in1.ok, true);
  if (!in1.ok) throw new Error(in1.error);
  assert.equal(in1.createdItem, true);
  sState = in1.state;
  const batteryId = in1.item.id;

  // Reject stock-out without recipient
  const badOutNoRecipient = registerTransaction(
    sState,
    { itemId: batteryId, type: "out", quantity: 3, recipient: "   " },
    fixedNow
  );
  assert.equal(badOutNoRecipient.ok, false, "Stock-out without recipient must fail");

  // Reject over-withdrawal
  const badOutOver = registerTransaction(
    sState,
    { itemId: batteryId, type: "out", quantity: 25, recipient: "张工" },
    fixedNow
  );
  assert.equal(badOutOver.ok, false, "Stock-out exceeding current stock must fail");

  // Valid stock-outs + another stock-in (including backdated check for chronological running balance)
  const out1 = registerTransaction(
    sState,
    {
      itemId: batteryId,
      type: "out",
      quantity: 6,
      recipient: "张工",
      department: "IQC",
      occurredAt: "2026-12-25 09:15",
      note: "换电池",
    },
    fixedNow
  );
  assert.equal(out1.ok, true);
  if (!out1.ok) throw new Error(out1.error);
  sState = out1.state;

  const out2 = registerTransaction(
    sState,
    {
      itemId: batteryId,
      type: "out",
      quantity: 10,
      recipient: "李敏",
      department: "OQC",
      occurredAt: "2026-12-22 14:00", // chronologically BEFORE out1!
    },
    fixedNow
  );
  assert.equal(out2.ok, true);
  if (!out2.ok) throw new Error(out2.error);
  sState = out2.state;

  // Update item minStock = 5 and rename -> should trigger low stock (4 <= 5) and propagate name
  const upItem = upsertStockItem(
    sState,
    {
      id: batteryId,
      name: "数显卡尺纽扣电池 SR44",
      spec: "1.55V",
      unit: "粒",
      category: "量具配件",
      location: "A-01",
      initialStock: 0,
      minStock: 5,
      note: "",
    },
    fixedNow
  );
  assert.equal(upItem.ok, true);
  if (!upItem.ok) throw new Error(upItem.error);
  sState = upItem.state;

  const ledgerView = computeStockLedger(sState, fixedNow);
  const batteryComputed = ledgerView.itemsById.get(batteryId)!;
  assert.equal(batteryComputed.currentStock, 4);
  assert.equal(batteryComputed.totalIn, 20);
  assert.equal(batteryComputed.totalOut, 16);
  assert.equal(batteryComputed.status, "low");
  assert.equal(batteryComputed.lastRecipient, "张工");
  assert.equal(batteryComputed.lastOutAt, "2026-12-25 09:15");
  assert.equal(ledgerView.summary.todayOutQty, 6);
  assert.equal(ledgerView.summary.lowStockCount, 1);
  assert.equal(ledgerView.recipients.length, 2);

  // Verify chronological running balance:
  // 2026-12-20 (+20 -> 20), 2026-12-22 (-10 -> 10), 2026-12-25 (-6 -> 4)
  // Display order is newest-first:
  assert.equal(ledgerView.transactions[0].occurredAt, "2026-12-25 09:15");
  assert.equal(ledgerView.transactions[0].balanceBefore, 10);
  assert.equal(ledgerView.transactions[0].balanceAfter, 4);
  assert.equal(ledgerView.transactions[0].itemName, "数显卡尺纽扣电池 SR44");
  assert.equal(ledgerView.transactions[1].occurredAt, "2026-12-22 14:00");
  assert.equal(ledgerView.transactions[1].balanceBefore, 20);
  assert.equal(ledgerView.transactions[1].balanceAfter, 10);

  // Update transaction guard against negative stock & valid update
  const badEdit = updateTransaction(sState, out1.transaction.id, { quantity: 15 }, fixedNow);
  assert.equal(badEdit.ok, false, "Editing tx into negative balance must be blocked");
  const goodEdit = updateTransaction(sState, out1.transaction.id, { quantity: 4 }, fixedNow);
  assert.equal(goodEdit.ok, true);
  if (!goodEdit.ok) throw new Error(goodEdit.error);
  assert.equal(computeStockLedger(goodEdit.state, fixedNow).itemsById.get(batteryId)!.currentStock, 6);

  // Date range & timestamp normalization checks
  assert.equal(normalizeDateTimeString("2026/12/5 8:7"), "2026-12-05 08:07");
  assert.equal(isTimestampInDateRange("2026-12-25 09:15", "today", "", "", fixedNow), true);
  assert.equal(isTimestampInDateRange("2026-12-22 14:00", "last7d", "", "", fixedNow), true);
  assert.equal(isTimestampInDateRange("2026-11-20 10:00", "thisMonth", "", "", fixedNow), false);

  // Delete tx & delete item checks
  const delTx = deleteTransaction(goodEdit.state, out2.transaction.id);
  assert.equal(computeStockLedger(delTx.state, fixedNow).itemsById.get(batteryId)!.currentStock, 16);
  const delItem = deleteStockItem(delTx.state, batteryId);
  assert.equal(delItem.removedTxCount, 2);
  assert.equal(delItem.state.items.length, 0);
  assert.equal(delItem.state.transactions.length, 0);

  // Sample dataset + Plain-text summary + 2-Sheet Excel Export & Re-import roundtrip + CSV import
  const sampleState = createSampleStockLedgerState(fixedNow);
  const sampleComputed = computeStockLedger(sampleState, fixedNow);
  assert.equal(sampleComputed.summary.itemCount, 5);
  assert.equal(sampleComputed.summary.recordCount, 8);
  const stockSummary = buildStockSummaryText(sampleComputed);
  assert.ok(stockSummary.includes("物资出入库台账摘要"));
  assert.ok(stockSummary.includes("数显卡尺纽扣电池"));

  const stockXlsxBlob = await buildStockLedgerExcelBlob(sampleComputed);
  assert.ok(stockXlsxBlob.size > 4000, "Generated 2-sheet stock ledger Excel should be non-empty");
  const stockXlsxBytes = new Uint8Array(await stockXlsxBlob.arrayBuffer());
  const roundtripImport = await importStockSpreadsheet(
    createEmptyLedgerState(),
    "stock-roundtrip.xlsx",
    stockXlsxBytes,
    fixedNow
  );
  assert.equal(roundtripImport.addedItems, 5, "Excel re-import should recover all 5 items");
  assert.equal(roundtripImport.addedTransactions, 8, "Excel re-import should recover all 8 transactions");
  const roundtripComputed = computeStockLedger(roundtripImport.nextState, fixedNow);
  assert.equal(
    roundtripComputed.summary.totalStockQty,
    sampleComputed.summary.totalStockQty,
    "Re-imported total stock quantity must match exported workbook exactly"
  );

  // CSV import check
  const csvSample = new TextEncoder().encode(
    "名称,入库,出库,领用人,领用时间,备注\n红宝石测针,5,,库管,2026-12-25 08:30,采购入库\n红宝石测针,,2,王工,2026-12-25 09:45,产线换针\n"
  );
  const csvImport = await importStockSpreadsheet(
    createEmptyLedgerState(),
    "records.csv",
    csvSample,
    fixedNow
  );
  assert.equal(csvImport.addedItems, 1);
  assert.equal(csvImport.addedTransactions, 2);
  assert.equal(computeStockLedger(csvImport.nextState, fixedNow).summary.totalStockQty, 3);
  console.log("✅ Stock In/Out Ledger (engine, chronological balance, validation, 2-sheet Excel & CSV roundtrip) passed");
}

main().catch((err) => {
  console.error("❌ Workbench test failed:", err);
  process.exit(1);
});
