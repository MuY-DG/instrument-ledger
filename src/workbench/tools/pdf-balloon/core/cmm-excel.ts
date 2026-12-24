import type { Marker, ToleranceStandard } from '../types';
import { CMM_TEMPLATE_BASE64 } from './cmm-template-base64';
import { recalculateMarkerDimension } from './tolerance-rules';

export interface CmmExcelRow {
  serialNo: string | number;
  nominal: number | null;
  tolPlus: number | null;
  tolMinus: number | null;
  instrument?: string;
}

export interface CmmEmbeddedImage {
  bytes: Uint8Array;
  ext: 'jpeg' | 'png';
  width: number;
  height: number;
  name: string;
}

export interface BuildCmmExcelOptions {
  /** Markers to export (automatically sorted by marker.number ascending) */
  markers: Marker[];
  /** Active unindicated tolerance standard applied to 'standard' markers */
  standard: ToleranceStandard;
  /** Optional ballooned drawing images embedded starting at Column R (R2), matching the finished template layout */
  embeddedImages?: CmmEmbeddedImage[];
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(b64, 'base64'));
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatXmlNumber(v: number): string {
  const rounded = Math.round(v * 100000) / 100000;
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

/**
 * Converts markers into CMM Excel rows using the selected unindicated tolerance standard.
 * Explicit tolerances, GD&T items, and manually edited rows remain untouched.
 */
export function markersToCmmRows(markers: Marker[], standard: ToleranceStandard): CmmExcelRow[] {
  const sorted = [...markers].sort(
    (a, b) => a.number - b.number || a.page - b.page || a.y - b.y || a.x - b.x,
  );
  return sorted.map((m) => {
    const resolved = m.dimension ? recalculateMarkerDimension(m.dimension, standard) : undefined;
    return {
      serialNo: m.number,
      nominal: resolved?.nominal ?? null,
      tolPlus: resolved?.tolPlus ?? null,
      tolMinus: resolved?.tolMinus ?? null,
      instrument: 'L',
    };
  });
}

function buildOutOfTolFormula(rowNum: number, measCol: 'F' | 'G' | 'H' | 'I' | 'J'): string {
  const ref = `${measCol}${rowNum}`;
  return (
    `IF(COUNT($B${rowNum},${ref})&lt;2,&quot;&quot;,` +
    `IF(ROUND(${ref}-($B${rowNum}+$C${rowNum}),6)&gt;0,ROUND(${ref}-($B${rowNum}+$C${rowNum}),6),` +
    `IF(ROUND(${ref}-($B${rowNum}-$D${rowNum}),6)&lt;0,ROUND(${ref}-($B${rowNum}-$D${rowNum}),6),&quot;&quot;)))`
  );
}

/**
 * Builds a single data row matching the verbatim styles and K / M:Q formulas
 * from the updated 三坐标模板.xlsx (COUNT + ROUND(…, 6) OK/NG judgment & signed out-of-tolerance excess).
 */
function buildDataRowXml(rowNum: number, row?: CmmExcelRow): string {
  const serialText = row ? String(row.serialNo) : String(rowNum - 2);
  const cellA = `<c r="A${rowNum}" s="21" t="inlineStr"><is><t>${escapeXml(serialText)}</t></is></c>`;
  const cellB =
    row && row.nominal !== null && Number.isFinite(row.nominal)
      ? `<c r="B${rowNum}" s="22"><v>${formatXmlNumber(row.nominal)}</v></c>`
      : `<c r="B${rowNum}" s="22"/>`;
  const cellC =
    row && row.tolPlus !== null && Number.isFinite(row.tolPlus)
      ? `<c r="C${rowNum}" s="22"><v>${formatXmlNumber(row.tolPlus)}</v></c>`
      : `<c r="C${rowNum}" s="22"/>`;
  const cellD =
    row && row.tolMinus !== null && Number.isFinite(row.tolMinus)
      ? `<c r="D${rowNum}" s="22"><v>${formatXmlNumber(row.tolMinus)}</v></c>`
      : `<c r="D${rowNum}" s="22"/>`;
  // Shared string index 10 in template is "L"
  const cellE =
    !row?.instrument || row.instrument === 'L'
      ? `<c r="E${rowNum}" s="22" t="s"><v>10</v></c>`
      : `<c r="E${rowNum}" s="22" t="inlineStr"><is><t>${escapeXml(row.instrument)}</t></is></c>`;

  // Verbatim K-column OK/NG judgment formula from 三坐标模板.xlsx (covers all 5 measurements F:J)
  const kFormula =
    `IF(OR(COUNT(B${rowNum})=0,COUNT(F${rowNum}:J${rowNum})=0),&quot;.&quot;,` +
    `IF(OR(ROUND(MAX(F${rowNum}:J${rowNum})-(B${rowNum}+C${rowNum}),6)&gt;0,` +
    `ROUND(MIN(F${rowNum}:J${rowNum})-(B${rowNum}-D${rowNum}),6)&lt;0),&quot;NG&quot;,&quot;OK&quot;))`;

  return (
    `<row r="${rowNum}" s="1" customFormat="1" ht="22" customHeight="1" spans="1:17">` +
    cellA +
    cellB +
    cellC +
    cellD +
    cellE +
    `<c r="F${rowNum}" s="23"/>` +
    `<c r="G${rowNum}" s="23"/>` +
    `<c r="H${rowNum}" s="23"/>` +
    `<c r="I${rowNum}" s="23"/>` +
    `<c r="J${rowNum}" s="23"/>` +
    `<c r="K${rowNum}" s="24" t="str"><f>${kFormula}</f><v>.</v></c>` +
    `<c r="L${rowNum}" s="25"/>` +
    `<c r="M${rowNum}" s="29" t="str"><f>${buildOutOfTolFormula(rowNum, 'F')}</f><v></v></c>` +
    `<c r="N${rowNum}" s="29" t="str"><f>${buildOutOfTolFormula(rowNum, 'G')}</f><v></v></c>` +
    `<c r="O${rowNum}" s="29" t="str"><f>${buildOutOfTolFormula(rowNum, 'H')}</f><v></v></c>` +
    `<c r="P${rowNum}" s="29" t="str"><f>${buildOutOfTolFormula(rowNum, 'I')}</f><v></v></c>` +
    `<c r="Q${rowNum}" s="30" t="str"><f>${buildOutOfTolFormula(rowNum, 'J')}</f><v></v></c>` +
    `</row>`
  );
}

function buildFooterRowsXml(lastDataRow: number): string {
  const f1 = lastDataRow + 1;
  const f2 = lastDataRow + 2;
  const f3 = lastDataRow + 3;
  const f4 = lastDataRow + 4;
  const f5 = lastDataRow + 5;
  // Shared string indices 26..29 in original template are Characteristic / Tool footers
  return (
    `<row r="${f1}" s="2" customFormat="1" ht="17.25"><c r="A${f1}" s="2" t="s"><v>26</v></c></row>` +
    `<row r="${f2}" s="2" customFormat="1" ht="17.25"><c r="A${f2}" s="2" t="s"><v>27</v></c></row>` +
    `<row r="${f3}" s="2" customFormat="1" ht="17.25"/>` +
    `<row r="${f4}" s="2" customFormat="1" ht="17.25"><c r="A${f4}" s="2" t="s"><v>28</v></c></row>` +
    `<row r="${f5}" s="2" customFormat="1" ht="17.25"><c r="A${f5}" s="2" t="s"><v>29</v></c></row>`
  );
}

function buildConditionalFormattingXml(lastDataRow: number): string {
  return (
    `<conditionalFormatting sqref="F3:J${lastDataRow}">` +
    `<cfRule type="expression" dxfId="0" priority="1"><formula>AND(ISNUMBER(F3),ISNUMBER($B3),OR(ROUND(F3-($B3+$C3),6)&gt;0,ROUND(F3-($B3-$D3),6)&lt;0))</formula></cfRule>` +
    `</conditionalFormatting>` +
    `<conditionalFormatting sqref="K3:K${lastDataRow}">` +
    `<cfRule type="cellIs" dxfId="1" priority="2" stopIfTrue="1" operator="equal"><formula>&quot;NG&quot;</formula></cfRule>` +
    `</conditionalFormatting>` +
    `<conditionalFormatting sqref="M3:Q${lastDataRow}">` +
    `<cfRule type="expression" dxfId="0" priority="3" stopIfTrue="1"><formula>AND(ISNUMBER(M3),M3&lt;&gt;0)</formula></cfRule>` +
    `</conditionalFormatting>`
  );
}

function buildDrawingXml(images: CmmEmbeddedImage[]): {
  drawingXml: string;
  drawingRelsXml: string;
} {
  // Match GEN2-1P8S-隔离板01 finished workbook: anchor starting at Column R (index 17), Row 2 (index 1),
  // spanning 13 columns (~990px wide at col width 10.25) with aspect-ratio-preserved row span.
  const startCol = 17;
  const spanCols = 13;
  const approxColPx = 76;
  const approxRowPx = 29.33; // data row height = 22pt (~29.33px at 96dpi)
  const targetWidthPx = spanCols * approxColPx;

  let curRow = 1;
  const anchors: string[] = [];
  const rels: string[] = [];

  images.forEach((img, idx) => {
    const id = idx + 1;
    const rId = `rId${id}`;
    const safeW = Math.max(1, img.width);
    const safeH = Math.max(1, img.height);
    const targetHeightPx = targetWidthPx * (safeH / safeW);
    const spanRows = Math.max(8, Math.round(targetHeightPx / approxRowPx));
    const endRow = curRow + spanRows;
    const endCol = startCol + spanCols;

    anchors.push(
      `<xdr:twoCellAnchor editAs="oneCell">` +
        `<xdr:from><xdr:col>${startCol}</xdr:col><xdr:colOff>9525</xdr:colOff><xdr:row>${curRow}</xdr:row><xdr:rowOff>9525</xdr:rowOff></xdr:from>` +
        `<xdr:to><xdr:col>${endCol}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${endRow}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>` +
        `<xdr:pic>` +
        `<xdr:nvPicPr><xdr:cNvPr id="${id + 1}" name="图片 ${id}" descr="${escapeXml(img.name)}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>` +
        `<xdr:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>` +
        `<xdr:spPr><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr>` +
        `</xdr:pic>` +
        `<xdr:clientData/>` +
        `</xdr:twoCellAnchor>`,
    );

    rels.push(
      `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image${id}.${img.ext}"/>`,
    );

    curRow = endRow + 2;
  });

  const drawingXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n` +
    `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
    anchors.join('') +
    `</xdr:wsDr>`;

  const drawingRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    rels.join('') +
    `</Relationships>`;

  return { drawingXml, drawingRelsXml };
}

/**
 * Generates an .xlsx binary buffer based verbatim on the company's 三坐标模板.xlsx,
 * preserving all styles, number formats (0.00_ / +0.0000_ ), page break setup, footers,
 * conditional formatting, and OK/NG + out-of-tolerance formulas.
 */
export async function buildCmmExcelBytes(options: BuildCmmExcelOptions): Promise<Uint8Array> {
  const { default: JSZip } = await import('jszip');
  const templateBytes = decodeBase64ToBytes(CMM_TEMPLATE_BASE64);
  const zip = await JSZip.loadAsync(templateBytes);

  const sheetFile = zip.file('xl/worksheets/sheet1.xml');
  if (!sheetFile) {
    throw new Error('三坐标模板缺少工作表 xl/worksheets/sheet1.xml');
  }
  const origSheetXml = await sheetFile.async('string');

  // Extract verbatim prefix up to row 3 (keeps worksheet headers, sheetViews, cols, and rows 1-2 intact)
  const row3Idx = origSheetXml.indexOf('<row r="3"');
  const sheetDataEndIdx = origSheetXml.indexOf('</sheetData>');
  const mergeStartIdx = origSheetXml.indexOf('<mergeCells');
  const mergeEndIdx = origSheetXml.indexOf('</mergeCells>');
  const pageMarginsIdx = origSheetXml.indexOf('<pageMargins');

  if (row3Idx < 0 || sheetDataEndIdx < 0 || mergeStartIdx < 0 || mergeEndIdx < 0 || pageMarginsIdx < 0) {
    throw new Error('三坐标模板结构异常，无法解析工作表区段');
  }

  const rows = markersToCmmRows(options.markers, options.standard);
  const dataRowCount = Math.max(16, rows.length);
  const lastDataRow = 2 + dataRowCount;
  const lastFooterRow = lastDataRow + 5;

  const prefixXml = origSheetXml
    .slice(0, row3Idx)
    .replace(/<dimension ref="[^"]*"\/>/, `<dimension ref="A1:IV${lastFooterRow}"/>`);

  const dataRowsXml: string[] = [];
  for (let i = 0; i < dataRowCount; i++) {
    dataRowsXml.push(buildDataRowXml(3 + i, rows[i]));
  }

  const footerRowsXml = buildFooterRowsXml(lastDataRow);
  const mergeCellsXml = origSheetXml.slice(mergeStartIdx, mergeEndIdx + '</mergeCells>'.length);
  const autoFilterXml = `<autoFilter ref="A2:Q${lastDataRow + 2}" xmlns:etc="http://www.wps.cn/officeDocument/2017/etCustomData" etc:filterBottomFollowUsedRange="0"><extLst/></autoFilter>`;
  const condFormatXml = buildConditionalFormattingXml(lastDataRow);
  let tailXml = origSheetXml.slice(pageMarginsIdx);

  // Keep workbook's _xlnm._FilterDatabase definedName synchronized with expanded autoFilter range
  const wbFile = zip.file('xl/workbook.xml');
  if (wbFile) {
    const wbXml = await wbFile.async('string');
    const updatedWbXml = wbXml.replace(
      /(<definedName name="_xlnm\._FilterDatabase"[^>]*>)L!\$A\$2:\$Q\$\d+(<\/definedName>)/,
      (_, p1: string, p2: string) => `${p1}L!$A$2:$Q$${lastDataRow + 2}${p2}`,
    );
    if (updatedWbXml !== wbXml) {
      zip.file('xl/workbook.xml', updatedWbXml);
    }
  }

  const images = options.embeddedImages?.filter((img) => img.bytes.byteLength > 0) ?? [];
  if (images.length > 0) {
    // Inject drawing reference right before </worksheet>
    tailXml = tailXml.replace('</worksheet>', '<drawing r:id="rId1"/></worksheet>');

    const { drawingXml, drawingRelsXml } = buildDrawingXml(images);
    images.forEach((img, idx) => {
      zip.file(`xl/media/image${idx + 1}.${img.ext}`, img.bytes);
    });
    zip.file('xl/drawings/drawing1.xml', drawingXml);
    zip.file('xl/drawings/_rels/drawing1.xml.rels', drawingRelsXml);
    zip.file(
      'xl/worksheets/_rels/sheet1.xml.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n` +
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
        `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>` +
        `</Relationships>`,
    );

    // Register image extensions and drawing override in [Content_Types].xml
    const ctFile = zip.file('[Content_Types].xml');
    if (ctFile) {
      let ctXml = await ctFile.async('string');
      const needsJpeg = images.some((i) => i.ext === 'jpeg');
      const needsPng = images.some((i) => i.ext === 'png');
      if (needsJpeg && !ctXml.includes('Extension="jpeg"')) {
        ctXml = ctXml.replace(
          '<Default Extension="xml"',
          '<Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="xml"',
        );
      }
      if (needsPng && !ctXml.includes('Extension="png"')) {
        ctXml = ctXml.replace(
          '<Default Extension="xml"',
          '<Default Extension="png" ContentType="image/png"/><Default Extension="xml"',
        );
      }
      if (!ctXml.includes('/xl/drawings/drawing1.xml')) {
        ctXml = ctXml.replace(
          '</Types>',
          '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>',
        );
      }
      zip.file('[Content_Types].xml', ctXml);
    }
  }

  const newSheetXml =
    prefixXml +
    dataRowsXml.join('') +
    footerRowsXml +
    '</sheetData>' +
    autoFilterXml +
    mergeCellsXml +
    condFormatXml +
    tailXml;

  zip.file('xl/worksheets/sheet1.xml', newSheetXml);

  return zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}

export async function buildCmmExcelBlob(options: BuildCmmExcelOptions): Promise<Blob> {
  const bytes = await buildCmmExcelBytes(options);
  return new Blob([bytes.slice().buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}
