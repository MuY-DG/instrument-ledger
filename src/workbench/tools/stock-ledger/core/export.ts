import type {
  ComputedStockLedger,
  ComputedStockTransaction,
  StockItem,
  StockLedgerState,
  StockTransaction,
} from "../types";
import {
  formatLocalDateTime,
  formatQty,
  normalizeDateTimeString,
  roundQty,
} from "./engine";

const STATUS_LABEL: Record<string, string> = {
  normal: "库存正常",
  low: "低库存预警",
  out_of_stock: "已缺货",
  negative: "库存异常(负)",
};

export function getStockStatusLabel(status: string): string {
  return STATUS_LABEL[status] ?? status;
}

/**
 * Builds a clean, shop-floor-ready handover summary for DingTalk / WeCom / email.
 */
export function buildStockSummaryText(
  computed: ComputedStockLedger,
  filteredTxs?: readonly ComputedStockTransaction[]
): string {
  const now = formatLocalDateTime();
  const txs = filteredTxs ?? computed.transactions;
  const lines: string[] = [
    `【QI / QC 物资出入库台账摘要】`,
    `生成时间：${now}`,
    `物资种类：${computed.summary.itemCount} 种 | 当前总库存：${formatQty(computed.summary.totalStockQty)} | 累计入库：+${formatQty(computed.summary.totalInQty)} | 累计出库：-${formatQty(computed.summary.totalOutQty)}`,
  ];

  const alertItems = computed.items.filter((it) => it.status !== "normal");
  if (alertItems.length > 0) {
    lines.push(
      `预警提醒：${alertItems
        .map(
          (it) =>
            `${it.name}(余 ${formatQty(it.currentStock)}${it.unit}/${STATUS_LABEL[it.status]})`
        )
        .join("、")}`
    );
  }

  lines.push(`----------------------------------------`);
  lines.push(`【库存清单（共 ${computed.items.length} 种）】`);
  for (const it of computed.items.slice(0, 30)) {
    const lastInfo = it.lastRecipient
      ? ` | 最近领用：${it.lastRecipient} (${it.lastOutAt})`
      : "";
    lines.push(
      `• ${it.name}${it.spec ? ` [${it.spec}]` : ""} | 库存 ${formatQty(it.currentStock)} ${it.unit} (入 +${formatQty(it.totalIn)} / 出 -${formatQty(it.totalOut)})${lastInfo}`
    );
  }
  if (computed.items.length > 30) {
    lines.push(`… 其余 ${computed.items.length - 30} 种物资请见 Excel 报表`);
  }

  lines.push(`----------------------------------------`);
  lines.push(`【最近出入库记录（显示 ${Math.min(txs.length, 20)} / ${txs.length} 条）】`);
  for (const tx of txs.slice(0, 20)) {
    const dir = tx.type === "in" ? `入库 +${formatQty(tx.quantity)}` : `出库 -${formatQty(tx.quantity)}`;
    const who = tx.recipient
      ? `${tx.type === "in" ? "经办" : "领用"}：${tx.recipient}${tx.department ? `(${tx.department})` : ""}`
      : "未填经办人";
    lines.push(
      `• ${tx.occurredAt} | ${tx.itemName} | ${dir}${tx.unit} | 结存 ${formatQty(tx.balanceAfter)}${tx.unit} | ${who}${tx.note ? ` | ${tx.note}` : ""}`
    );
  }

  return lines.join("\n");
}

/**
 * Generates a formatted 2-Sheet Excel (.xlsx) workbook:
 * - Sheet 1: 出入库记录表 (all movements with before/after balance, recipient, time)
 * - Sheet 2: 当前库存汇总 (all items with initial, cumulative in/out, stock health, last recipient)
 */
export async function buildStockLedgerExcelBlob(
  computed: ComputedStockLedger,
  filteredTxs?: readonly ComputedStockTransaction[]
): Promise<Blob> {
  const mod = await import("exceljs");
  const ExcelJS =
    (mod as unknown as { default?: typeof import("exceljs") }).default ?? mod;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "QI/QC 质量工具台 · 物资出入库记录表";
  workbook.created = new Date();

  const txs = filteredTxs ?? computed.transactions;
  const exportTime = formatLocalDateTime();

  // ---- Sheet 1: 出入库记录明细 ----
  const txSheet = workbook.addWorksheet("出入库记录表", {
    views: [{ state: "frozen", ySplit: 3 }],
  });

  txSheet.mergeCells("A1:M1");
  const txTitle = txSheet.getCell("A1");
  txTitle.value = "物资出入库记录表";
  txTitle.font = {
    name: "Microsoft YaHei",
    size: 14,
    bold: true,
    color: { argb: "FF0F172A" },
  };
  txTitle.alignment = { vertical: "middle", horizontal: "left" };
  txSheet.getRow(1).height = 28;

  txSheet.mergeCells("A2:M2");
  const txSub = txSheet.getCell("A2");
  txSub.value = `导出时间：${exportTime} · 共 ${txs.length} 条流水记录 · 物资种类 ${computed.summary.itemCount} 种`;
  txSub.font = { name: "Microsoft YaHei", size: 9.5, color: { argb: "FF64748B" } };
  txSub.alignment = { vertical: "middle", horizontal: "left" };
  txSheet.getRow(2).height = 18;

  const txHeaders = [
    "序号",
    "领用/登记时间",
    "类型",
    "名称",
    "规格型号",
    "入库",
    "出库",
    "变动前库存",
    "库存（结存）",
    "单位",
    "领用人/经办人",
    "部门/产线",
    "备注",
  ];
  const txColWidths = [7, 18, 9, 24, 18, 11, 11, 12, 13, 8, 14, 16, 26];
  txColWidths.forEach((w, idx) => {
    txSheet.getColumn(idx + 1).width = w;
  });

  const txHeaderRow = txSheet.getRow(3);
  txHeaders.forEach((h, idx) => {
    const cell = txHeaderRow.getCell(idx + 1);
    cell.value = h;
    cell.font = {
      name: "Microsoft YaHei",
      size: 10,
      bold: true,
      color: { argb: "FFFFFFFF" },
    };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF18181B" },
    };
    cell.alignment = { vertical: "middle", horizontal: "center" };
    cell.border = {
      top: { style: "thin", color: { argb: "FF3F3F46" } },
      bottom: { style: "thin", color: { argb: "FF3F3F46" } },
      left: { style: "thin", color: { argb: "FF3F3F46" } },
      right: { style: "thin", color: { argb: "FF3F3F46" } },
    };
  });
  txHeaderRow.height = 24;

  txs.forEach((tx, idx) => {
    const row = txSheet.getRow(idx + 4);
    const isIn = tx.type === "in";
    const vals = [
      idx + 1,
      tx.occurredAt,
      isIn ? "入库" : "出库",
      tx.itemName,
      tx.spec || "-",
      isIn ? tx.quantity : "",
      isIn ? "" : tx.quantity,
      tx.balanceBefore,
      tx.balanceAfter,
      tx.unit,
      tx.recipient || "-",
      tx.department || "-",
      tx.note || "",
    ];
    vals.forEach((v, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      cell.value = v;
      cell.font = {
        name: "Microsoft YaHei",
        size: 9.5,
        color: { argb: "FF18181B" },
      };
      cell.alignment = {
        vertical: "middle",
        horizontal: cIdx === 0 || cIdx === 2 || (cIdx >= 5 && cIdx <= 9) ? "center" : "left",
      };
      cell.border = {
        top: { style: "thin", color: { argb: "FFE4E4E7" } },
        bottom: { style: "thin", color: { argb: "FFE4E4E7" } },
        left: { style: "thin", color: { argb: "FFE4E4E7" } },
        right: { style: "thin", color: { argb: "FFE4E4E7" } },
      };
      if (cIdx === 2 || (cIdx === 5 && isIn) || (cIdx === 6 && !isIn)) {
        cell.font = {
          name: "Microsoft YaHei",
          size: 9.5,
          bold: true,
          color: { argb: isIn ? "FF047857" : "FFBE123C" },
        };
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: isIn ? "FFECFDF5" : "FFFFF1F2" },
        };
      }
      if (cIdx === 8) {
        cell.font = {
          name: "Microsoft YaHei",
          size: 9.5,
          bold: true,
          color: { argb: tx.balanceAfter <= 0 ? "FFBE123C" : "FF0F172A" },
        };
      }
    });
    row.height = 21;
  });

  // ---- Sheet 2: 当前库存汇总 ----
  const invSheet = workbook.addWorksheet("当前库存汇总", {
    views: [{ state: "frozen", ySplit: 3 }],
  });

  invSheet.mergeCells("A1:N1");
  const invTitle = invSheet.getCell("A1");
  invTitle.value = "当前物资库存汇总表";
  invTitle.font = {
    name: "Microsoft YaHei",
    size: 14,
    bold: true,
    color: { argb: "FF0F172A" },
  };
  invTitle.alignment = { vertical: "middle", horizontal: "left" };
  invSheet.getRow(1).height = 28;

  invSheet.mergeCells("A2:N2");
  const invSub = invSheet.getCell("A2");
  invSub.value = `导出时间：${exportTime} · 共 ${computed.items.length} 种物资 · 当前总库存 ${formatQty(computed.summary.totalStockQty)}`;
  invSub.font = { name: "Microsoft YaHei", size: 9.5, color: { argb: "FF64748B" } };
  invSub.alignment = { vertical: "middle", horizontal: "left" };
  invSheet.getRow(2).height = 18;

  const invHeaders = [
    "序号",
    "名称",
    "规格型号",
    "分类",
    "存放位置",
    "期初库存",
    "累计入库",
    "累计出库",
    "当前库存",
    "单位",
    "安全库存",
    "库存状态",
    "最近领用人",
    "最近领用时间",
  ];
  const invColWidths = [7, 24, 18, 12, 16, 11, 11, 11, 12, 8, 11, 13, 14, 18];
  invColWidths.forEach((w, idx) => {
    invSheet.getColumn(idx + 1).width = w;
  });

  const invHeaderRow = invSheet.getRow(3);
  invHeaders.forEach((h, idx) => {
    const cell = invHeaderRow.getCell(idx + 1);
    cell.value = h;
    cell.font = {
      name: "Microsoft YaHei",
      size: 10,
      bold: true,
      color: { argb: "FFFFFFFF" },
    };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF18181B" },
    };
    cell.alignment = { vertical: "middle", horizontal: "center" };
    cell.border = {
      top: { style: "thin", color: { argb: "FF3F3F46" } },
      bottom: { style: "thin", color: { argb: "FF3F3F46" } },
      left: { style: "thin", color: { argb: "FF3F3F46" } },
      right: { style: "thin", color: { argb: "FF3F3F46" } },
    };
  });
  invHeaderRow.height = 24;

  computed.items.forEach((it, idx) => {
    const row = invSheet.getRow(idx + 4);
    const vals = [
      idx + 1,
      it.name,
      it.spec || "-",
      it.category || "-",
      it.location || "-",
      it.initialStock,
      it.totalIn,
      it.totalOut,
      it.currentStock,
      it.unit,
      it.minStock,
      STATUS_LABEL[it.status] ?? it.status,
      it.lastRecipient || "-",
      it.lastOutAt || "-",
    ];
    vals.forEach((v, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      cell.value = v;
      cell.font = {
        name: "Microsoft YaHei",
        size: 9.5,
        color: { argb: "FF18181B" },
      };
      cell.alignment = {
        vertical: "middle",
        horizontal: cIdx === 0 || (cIdx >= 5 && cIdx <= 11) ? "center" : "left",
      };
      cell.border = {
        top: { style: "thin", color: { argb: "FFE4E4E7" } },
        bottom: { style: "thin", color: { argb: "FFE4E4E7" } },
        left: { style: "thin", color: { argb: "FFE4E4E7" } },
        right: { style: "thin", color: { argb: "FFE4E4E7" } },
      };
      if (cIdx === 6 && it.totalIn > 0) {
        cell.font = { name: "Microsoft YaHei", size: 9.5, color: { argb: "FF047857" } };
      }
      if (cIdx === 7 && it.totalOut > 0) {
        cell.font = { name: "Microsoft YaHei", size: 9.5, color: { argb: "FFBE123C" } };
      }
      if (cIdx === 8) {
        cell.font = { name: "Microsoft YaHei", size: 9.5, bold: true, color: { argb: "FF0F172A" } };
      }
      if (cIdx === 11) {
        const isBad = it.status === "out_of_stock" || it.status === "negative";
        const isWarn = it.status === "low";
        cell.font = {
          name: "Microsoft YaHei",
          size: 9.5,
          bold: true,
          color: {
            argb: isBad ? "FFBE123C" : isWarn ? "FFB45309" : "FF047857",
          },
        };
        cell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: {
            argb: isBad ? "FFFFF1F2" : isWarn ? "FFFFFBEB" : "FFECFDF5",
          },
        };
      }
    });
    row.height = 21;
  });

  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}

export interface ImportedStockResult {
  addedItems: number;
  addedTransactions: number;
  nextState: StockLedgerState;
}

function cellToString(val: unknown): string {
  if (val === null || val === undefined) return "";
  if (val instanceof Date) return formatLocalDateTime(val);
  if (typeof val === "object" && "text" in (val as Record<string, unknown>)) {
    return String((val as { text?: unknown }).text ?? "").trim();
  }
  if (typeof val === "object" && "result" in (val as Record<string, unknown>)) {
    return cellToString((val as { result?: unknown }).result);
  }
  return String(val).trim();
}

function cellToNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  if (typeof val === "number") return Number.isFinite(val) ? val : null;
  const cleaned = cellToString(val).replace(/[,，+\s]/g, "");
  if (!cleaned || cleaned === "-") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function parseCsvLines(text: string): unknown[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const firstLine = clean.split(/\r?\n/)[0] ?? "";
  const sep = firstLine.includes("\t") && !firstLine.includes(",") ? "\t" : ",";

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"' && clean[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === sep) {
      row.push(field.trim());
      field = "";
    } else if (ch === "\n") {
      row.push(field.trim());
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
      field = "";
    } else if (ch !== "\r") {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c !== "")) rows.push(row);
  return rows;
}

interface ColumnMapping {
  headerRowIdx: number;
  name: number;
  spec: number;
  unit: number;
  category: number;
  location: number;
  initialStock: number;
  currentStock: number;
  minStock: number;
  type: number;
  inQty: number;
  outQty: number;
  qty: number;
  recipient: number;
  department: number;
  occurredAt: number;
  note: number;
}

function detectColumns(rows: unknown[][]): ColumnMapping | null {
  const maxScan = Math.min(rows.length, 8);
  for (let r = 0; r < maxScan; r++) {
    const cells = rows[r].map((c) => cellToString(c).toLowerCase());
    const find = (
      patterns: string[],
      exclude: string[] = []
    ) =>
      cells.findIndex((c) => {
        if (!c) return false;
        if (exclude.some((ex) => c.includes(ex))) return false;
        return patterns.some((p) => {
          if (/^[a-z0-9_]+$/.test(p) && p.length <= 4) {
            return c === p;
          }
          return c === p || c.includes(p);
        });
      });

    const nameIdx = find(["物资名称", "物料名称", "品名", "名称", "item name", "name"]);
    if (nameIdx < 0) continue;

    return {
      headerRowIdx: r,
      name: nameIdx,
      spec: find(["规格型号", "规格", "型号", "spec"]),
      unit: find(["单位", "unit"]),
      category: find(["分类", "类别", "category"]),
      location: find(["存放位置", "库位", "位置", "location"]),
      initialStock: find(["期初库存", "初始库存", "initial"]),
      currentStock: find(["当前库存", "库存（结存）", "结存库存", "结存", "库存", "stock"], ["期初", "初始", "安全", "预警", "最低", "变动前"]),
      minStock: find(["安全库存", "预警库存", "最低库存", "minstock"]),
      type: find(["出入库类型", "类型", "方向", "type"]),
      inQty: find(["入库数量", "入库数", "入库", "stock in", "in"], ["累计", "时间", "日期"]),
      outQty: find(["出库数量", "出库数", "出库", "领用数量", "stock out", "out"], ["累计", "时间", "日期"]),
      qty: find(["变动数量", "数量", "quantity", "qty"], ["入库", "出库", "领用"]),
      recipient: find(["领用人", "经办人", "使用人", "recipient"], ["时间", "部门"]),
      department: find(["部门", "产线", "department"]),
      occurredAt: find(["领用/登记时间", "领用时间", "登记时间", "发生时间", "时间", "日期", "time", "date"]),
      note: find(["备注", "用途", "说明", "note", "remark"]),
    };
  }
  return null;
}

/**
 * Imports Excel (.xlsx) or CSV/TSV files into an existing StockLedgerState.
 * Handles both inventory catalog sheets and transaction log sheets (including 2-sheet roundtrips).
 */
export async function importStockSpreadsheet(
  currentState: StockLedgerState,
  fileName: string,
  bytes: Uint8Array,
  now: Date = new Date()
): Promise<ImportedStockResult> {
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  const sheetsRows: Array<{ sheetName: string; rows: unknown[][] }> = [];

  if (ext === "csv" || ext === "tsv" || ext === "txt") {
    const text = new TextDecoder("utf-8").decode(bytes);
    sheetsRows.push({ sheetName: fileName, rows: parseCsvLines(text) });
  } else {
    const mod = await import("exceljs");
    const ExcelJS =
      (mod as unknown as { default?: typeof import("exceljs") }).default ?? mod;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    wb.eachSheet((ws) => {
      const rows: unknown[][] = [];
      ws.eachRow({ includeEmpty: false }, (row) => {
        const vals = Array.isArray(row.values) ? row.values.slice(1) : [];
        rows.push(vals);
      });
      sheetsRows.push({ sheetName: ws.name, rows });
    });
  }

  const nowStamp = formatLocalDateTime(now);
  const items: StockItem[] = currentState.items.map((it) => ({ ...it }));
  const transactions: StockTransaction[] = currentState.transactions.map((t) => ({ ...t }));
  const itemByLowerName = new Map<string, StockItem>();
  for (const it of items) {
    itemByLowerName.set(it.name.trim().toLowerCase(), it);
  }

  let addedItems = 0;
  let addedTransactions = 0;
  let seq = 0;

  // Prefer processing catalog/summary sheets first so initialStock / spec / minStock are established before txs
  const sortedSheets = sheetsRows.slice().sort((a, b) => {
    const aSummary = /库存|汇总|清单|catalog|inventory/i.test(a.sheetName) ? 0 : 1;
    const bSummary = /库存|汇总|清单|catalog|inventory/i.test(b.sheetName) ? 0 : 1;
    return aSummary - bSummary;
  });

  const hasTxSheet = sortedSheets.some((s) => {
    const m = detectColumns(s.rows);
    return Boolean(m && (m.inQty >= 0 || m.outQty >= 0 || m.type >= 0));
  });

  for (const sheet of sortedSheets) {
    const map = detectColumns(sheet.rows);
    if (!map) continue;

    const isTxSheet =
      map.type >= 0 ||
      (map.inQty >= 0 && !/库存汇总|清单/.test(sheet.sheetName)) ||
      (map.outQty >= 0 && !/库存汇总|清单/.test(sheet.sheetName));

    for (let r = map.headerRowIdx + 1; r < sheet.rows.length; r++) {
      const row = sheet.rows[r];
      const name = cellToString(row[map.name]);
      if (!name || name === "-") continue;

      const spec = map.spec >= 0 ? cellToString(row[map.spec]).replace(/^-$/, "") : "";
      const unit = map.unit >= 0 ? cellToString(row[map.unit]).replace(/^-$/, "") || "件" : "件";
      const category =
        map.category >= 0
          ? cellToString(row[map.category]).replace(/^-$/, "") || "常规耗材"
          : "常规耗材";
      const location =
        map.location >= 0 ? cellToString(row[map.location]).replace(/^-$/, "") : "";
      const minStock =
        map.minStock >= 0 ? Math.max(0, roundQty(cellToNumber(row[map.minStock]) ?? 0)) : 0;
      const note = map.note >= 0 ? cellToString(row[map.note]).replace(/^-$/, "") : "";

      const key = name.toLowerCase();
      let item = itemByLowerName.get(key);

      if (!item) {
        let initStock = 0;
        if (!isTxSheet) {
          if (map.initialStock >= 0 && hasTxSheet) {
            initStock = Math.max(0, roundQty(cellToNumber(row[map.initialStock]) ?? 0));
          } else if (map.currentStock >= 0) {
            initStock = Math.max(0, roundQty(cellToNumber(row[map.currentStock]) ?? 0));
          } else if (map.initialStock >= 0) {
            initStock = Math.max(0, roundQty(cellToNumber(row[map.initialStock]) ?? 0));
          }
        }
        seq += 1;
        item = {
          id: `stk-imp-${Date.now()}-${seq}`,
          name,
          spec,
          unit,
          category,
          location,
          initialStock: initStock,
          minStock,
          note: isTxSheet ? "" : note,
          createdAt: nowStamp,
          updatedAt: nowStamp,
        };
        items.push(item);
        itemByLowerName.set(key, item);
        addedItems += 1;
      } else if (!isTxSheet) {
        if (spec && !item.spec) item.spec = spec;
        if (location && !item.location) item.location = location;
        if (minStock > 0 && item.minStock === 0) item.minStock = minStock;
      }

      if (isTxSheet) {
        const typeRaw = map.type >= 0 ? cellToString(row[map.type]).toLowerCase() : "";
        const inVal = map.inQty >= 0 ? cellToNumber(row[map.inQty]) : null;
        const outVal = map.outQty >= 0 ? cellToNumber(row[map.outQty]) : null;
        const qtyVal = map.qty >= 0 ? cellToNumber(row[map.qty]) : null;

        let txType: "in" | "out" | null = null;
        let txQty = 0;

        if (inVal !== null && inVal > 0) {
          txType = "in";
          txQty = roundQty(inVal);
        } else if (outVal !== null && outVal > 0) {
          txType = "out";
          txQty = roundQty(outVal);
        } else if (qtyVal !== null && qtyVal > 0) {
          if (typeRaw.includes("入") || typeRaw === "in") {
            txType = "in";
            txQty = roundQty(qtyVal);
          } else if (typeRaw.includes("出") || typeRaw.includes("领") || typeRaw === "out") {
            txType = "out";
            txQty = roundQty(qtyVal);
          }
        }

        if (txType && txQty > 0) {
          const recipient =
            map.recipient >= 0 ? cellToString(row[map.recipient]).replace(/^-$/, "") : "";
          const department =
            map.department >= 0 ? cellToString(row[map.department]).replace(/^-$/, "") : "";
          const rawTime = map.occurredAt >= 0 ? row[map.occurredAt] : null;
          const occurredAt = normalizeDateTimeString(
            rawTime as string | Date | number | null,
            nowStamp
          );

          seq += 1;
          transactions.push({
            id: `tx-imp-${Date.now()}-${seq}`,
            itemId: item.id,
            itemName: item.name,
            type: txType,
            quantity: txQty,
            recipient,
            department,
            occurredAt,
            note,
            createdAt: `${occurredAt}:${String(seq % 60).padStart(2, "0")}.${String(
              seq % 1000
            ).padStart(3, "0")}`,
          });
          addedTransactions += 1;
        }
      }
    }
  }

  return {
    addedItems,
    addedTransactions,
    nextState: {
      version: 1,
      items,
      transactions,
    },
  };
}
