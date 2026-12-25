import type {
  ComputedStockItem,
  ComputedStockLedger,
  ComputedStockTransaction,
  DateRangePreset,
  RecipientItemBreakdown,
  RecipientSummary,
  RegisterTransactionInput,
  StockHealthStatus,
  StockItem,
  StockLedgerState,
  StockTransaction,
  UpdateTransactionInput,
  UpsertStockItemInput,
} from "../types";

export function roundQty(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 10000) / 10000;
}

export function formatQty(n: number): string {
  const r = roundQty(n);
  if (Number.isInteger(r)) return r.toLocaleString("zh-CN");
  return r.toLocaleString("zh-CN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4,
  });
}

export function formatLocalDateTime(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

export function formatLocalDate(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function toDateTimeLocalValue(stamp: string): string {
  const norm = normalizeDateTimeString(stamp);
  return norm.replace(" ", "T");
}

export function fromDateTimeLocalValue(val: string): string {
  const trimmed = val.trim();
  if (!trimmed) return formatLocalDateTime();
  return normalizeDateTimeString(trimmed);
}

/**
 * Normalizes various date/time inputs ("2026/12/25 9:5", "2026-12-25T10:30:00",
 * "2026-12-25", Date objects) into canonical "YYYY-MM-DD HH:mm".
 */
export function normalizeDateTimeString(
  raw: string | Date | number | null | undefined,
  fallback?: string
): string {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return formatLocalDateTime(raw);
  }
  if (typeof raw === "number" && Number.isFinite(raw)) {
    // Handle Excel serial dates (~20000..80000) vs Unix timestamps
    if (raw > 1_000_000_000_000) {
      return formatLocalDateTime(new Date(raw));
    }
    if (raw > 20000 && raw < 80000) {
      const utcDays = raw - 25569;
      const ms = Math.round(utcDays * 86400 * 1000);
      const d = new Date(ms);
      if (!Number.isNaN(d.getTime())) {
        const y = d.getUTCFullYear();
        const m = String(d.getUTCMonth() + 1).padStart(2, "0");
        const day = String(d.getUTCDate()).padStart(2, "0");
        const hh = String(d.getUTCHours()).padStart(2, "0");
        const mm = String(d.getUTCMinutes()).padStart(2, "0");
        return `${y}-${m}-${day} ${hh}:${mm}`;
      }
    }
  }
  const str = String(raw ?? "").trim();
  if (!str) return fallback ?? formatLocalDateTime();

  const match = str.match(
    /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{1,2})(?::\d{1,2})?)?/
  );
  if (match) {
    const y = match[1];
    const m = match[2].padStart(2, "0");
    const d = match[3].padStart(2, "0");
    const hh = (match[4] ?? "00").padStart(2, "0");
    const mm = (match[5] ?? "00").padStart(2, "0");
    return `${y}-${m}-${d} ${hh}:${mm}`;
  }

  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    return formatLocalDateTime(parsed);
  }
  return fallback ?? formatLocalDateTime();
}

export function createEmptyLedgerState(): StockLedgerState {
  return {
    version: 1,
    items: [],
    transactions: [],
  };
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function resolveHealthStatus(currentStock: number, minStock: number): StockHealthStatus {
  if (currentStock < 0) return "negative";
  if (currentStock === 0) return "out_of_stock";
  if (minStock > 0 && currentStock <= minStock) return "low";
  return "normal";
}

function compareTxAsc(a: StockTransaction, b: StockTransaction): number {
  const byTime = a.occurredAt.localeCompare(b.occurredAt);
  if (byTime !== 0) return byTime;
  const byCreated = a.createdAt.localeCompare(b.createdAt);
  if (byCreated !== 0) return byCreated;
  return a.id.localeCompare(b.id);
}

/**
 * Deterministic event-sourced calculation of every item's current stock, cumulative in/out,
 * every transaction's before/after balance, KPI summary, and per-recipient breakdown.
 */
export function computeStockLedger(
  state: StockLedgerState,
  now: Date = new Date()
): ComputedStockLedger {
  const todayPrefix = formatLocalDate(now);
  const itemMap = new Map<string, StockItem>();
  for (const item of state.items) {
    itemMap.set(item.id, item);
  }

  // Group transactions by itemId and sort chronologically for exact running balance
  const txByItem = new Map<string, StockTransaction[]>();
  for (const tx of state.transactions) {
    const list = txByItem.get(tx.itemId);
    if (list) list.push(tx);
    else txByItem.set(tx.itemId, [tx]);
  }

  const computedItems: ComputedStockItem[] = [];
  const itemsById = new Map<string, ComputedStockItem>();
  const computedTxList: ComputedStockTransaction[] = [];

  for (const item of state.items) {
    const list = (txByItem.get(item.id) ?? []).slice().sort(compareTxAsc);
    let running = roundQty(item.initialStock);
    let totalIn = 0;
    let totalOut = 0;
    let lastRecipient = "";
    let lastOutAt = "";
    let lastInAt = "";
    let lastTxAt = "";

    const tempTxs: Array<{
      tx: StockTransaction;
      balanceBefore: number;
      balanceAfter: number;
    }> = [];

    for (const tx of list) {
      const qty = Math.max(0, roundQty(tx.quantity));
      const balanceBefore = running;
      running = tx.type === "in" ? roundQty(running + qty) : roundQty(running - qty);
      const balanceAfter = running;

      if (tx.type === "in") {
        totalIn = roundQty(totalIn + qty);
        lastInAt = tx.occurredAt;
      } else {
        totalOut = roundQty(totalOut + qty);
        lastOutAt = tx.occurredAt;
        if (tx.recipient.trim()) {
          lastRecipient = tx.recipient.trim();
        }
      }
      lastTxAt = tx.occurredAt;
      tempTxs.push({ tx, balanceBefore, balanceAfter });
    }

    const computedItem: ComputedStockItem = {
      ...item,
      currentStock: running,
      totalIn,
      totalOut,
      txCount: list.length,
      lastRecipient,
      lastOutAt,
      lastInAt,
      lastTxAt,
      status: resolveHealthStatus(running, item.minStock),
    };
    computedItems.push(computedItem);
    itemsById.set(item.id, computedItem);

    for (const entry of tempTxs) {
      computedTxList.push({
        ...entry.tx,
        itemName: item.name,
        spec: item.spec,
        unit: item.unit || "件",
        category: item.category,
        location: item.location,
        balanceBefore: entry.balanceBefore,
        balanceAfter: entry.balanceAfter,
        currentStock: running,
      });
    }
  }

  // Handle any orphan transactions defensively (e.g., imported/corrupted state)
  for (const tx of state.transactions) {
    if (itemMap.has(tx.itemId)) continue;
    const qty = Math.max(0, roundQty(tx.quantity));
    const after = tx.type === "in" ? qty : -qty;
    computedTxList.push({
      ...tx,
      spec: "",
      unit: "件",
      category: "",
      location: "",
      balanceBefore: 0,
      balanceAfter: after,
      currentStock: after,
    });
  }

  // Sort items: alerts (negative/out/low) or recently touched can be sorted in UI;
  // default stable order: most recently active first, then name
  computedItems.sort((a, b) => {
    const tA = a.lastTxAt || a.updatedAt || a.createdAt;
    const tB = b.lastTxAt || b.updatedAt || b.createdAt;
    const cmp = tB.localeCompare(tA);
    if (cmp !== 0) return cmp;
    return a.name.localeCompare(b.name, "zh-CN");
  });

  // Sort transactions newest-first for ledger display
  computedTxList.sort((a, b) => compareTxAsc(b, a));

  // Summary metrics + Recipient aggregation
  let totalStockQty = 0;
  let totalInQty = 0;
  let totalOutQty = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  let negativeStockCount = 0;

  const categorySet = new Set<string>();
  for (const it of computedItems) {
    totalStockQty = roundQty(totalStockQty + it.currentStock);
    totalInQty = roundQty(totalInQty + it.totalIn);
    totalOutQty = roundQty(totalOutQty + it.totalOut);
    if (it.status === "low") lowStockCount += 1;
    else if (it.status === "out_of_stock") outOfStockCount += 1;
    else if (it.status === "negative") negativeStockCount += 1;
    if (it.category.trim()) categorySet.add(it.category.trim());
  }

  let todayInQty = 0;
  let todayOutQty = 0;
  let todayTxCount = 0;

  const recentRecipients: string[] = [];
  const seenRecent = new Set<string>();

  const recipientAggMap = new Map<
    string,
    {
      recipient: string;
      deptSet: Set<string>;
      outCount: number;
      totalOutQty: number;
      lastOutAt: string;
      itemMap: Map<string, RecipientItemBreakdown>;
    }
  >();

  for (const tx of computedTxList) {
    if (tx.occurredAt.startsWith(todayPrefix)) {
      todayTxCount += 1;
      if (tx.type === "in") todayInQty = roundQty(todayInQty + tx.quantity);
      else todayOutQty = roundQty(todayOutQty + tx.quantity);
    }

    const person = tx.recipient.trim();
    if (person && !seenRecent.has(person)) {
      seenRecent.add(person);
      if (recentRecipients.length < 12) {
        recentRecipients.push(person);
      }
    }

    if (tx.type === "out" && person) {
      let agg = recipientAggMap.get(person);
      if (!agg) {
        agg = {
          recipient: person,
          deptSet: new Set<string>(),
          outCount: 0,
          totalOutQty: 0,
          lastOutAt: tx.occurredAt,
          itemMap: new Map<string, RecipientItemBreakdown>(),
        };
        recipientAggMap.set(person, agg);
      }
      agg.outCount += 1;
      agg.totalOutQty = roundQty(agg.totalOutQty + tx.quantity);
      if (tx.occurredAt > agg.lastOutAt) agg.lastOutAt = tx.occurredAt;
      if (tx.department.trim()) agg.deptSet.add(tx.department.trim());

      const existingItem = agg.itemMap.get(tx.itemId);
      if (existingItem) {
        existingItem.totalOutQty = roundQty(existingItem.totalOutQty + tx.quantity);
        existingItem.count += 1;
        if (tx.occurredAt > existingItem.lastOutAt) {
          existingItem.lastOutAt = tx.occurredAt;
        }
      } else {
        agg.itemMap.set(tx.itemId, {
          itemId: tx.itemId,
          itemName: tx.itemName,
          unit: tx.unit,
          totalOutQty: tx.quantity,
          count: 1,
          lastOutAt: tx.occurredAt,
        });
      }
    }
  }

  const recipients: RecipientSummary[] = Array.from(recipientAggMap.values())
    .map((agg) => ({
      recipient: agg.recipient,
      departments: Array.from(agg.deptSet),
      outCount: agg.outCount,
      totalOutQty: agg.totalOutQty,
      distinctItems: agg.itemMap.size,
      lastOutAt: agg.lastOutAt,
      items: Array.from(agg.itemMap.values()).sort(
        (a, b) => b.totalOutQty - a.totalOutQty || b.lastOutAt.localeCompare(a.lastOutAt)
      ),
    }))
    .sort((a, b) => b.lastOutAt.localeCompare(a.lastOutAt) || b.totalOutQty - a.totalOutQty);

  return {
    items: computedItems,
    itemsById,
    transactions: computedTxList,
    summary: {
      itemCount: computedItems.length,
      recordCount: computedTxList.length,
      totalStockQty,
      totalInQty,
      totalOutQty,
      todayInQty,
      todayOutQty,
      todayTxCount,
      lowStockCount,
      outOfStockCount,
      negativeStockCount,
    },
    recipients,
    recentRecipients,
    categories: Array.from(categorySet).sort((a, b) => a.localeCompare(b, "zh-CN")),
  };
}

export function isTimestampInDateRange(
  occurredAt: string,
  preset: DateRangePreset,
  customStart: string,
  customEnd: string,
  now: Date = new Date()
): boolean {
  if (preset === "all") return true;
  const datePart = occurredAt.slice(0, 10);
  if (preset === "today") {
    return datePart === formatLocalDate(now);
  }
  if (preset === "last7d") {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
    const startStr = formatLocalDate(start);
    const endStr = formatLocalDate(now);
    return datePart >= startStr && datePart <= endStr;
  }
  if (preset === "thisMonth") {
    const monthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    return datePart.startsWith(monthPrefix);
  }
  if (customStart && datePart < customStart) return false;
  if (customEnd && datePart > customEnd) return false;
  return true;
}

export function findItemByName(
  items: readonly StockItem[],
  name: string
): StockItem | undefined {
  const key = name.trim().toLowerCase();
  if (!key) return undefined;
  return items.find((it) => it.name.trim().toLowerCase() === key);
}

export type MutationResult<T> =
  | ({ ok: true; state: StockLedgerState } & T)
  | { ok: false; error: string };

/**
 * Registers a stock-in or stock-out movement.
 * - Automatically creates a new catalog item when stocking-in an unknown item name.
 * - Enforces positive quantities, recipient on stock-out, and available stock checks.
 */
export function registerTransaction(
  state: StockLedgerState,
  input: RegisterTransactionInput,
  now: Date = new Date()
): MutationResult<{ item: StockItem; transaction: StockTransaction; createdItem: boolean }> {
  const qty = roundQty(Number(input.quantity));
  if (!Number.isFinite(qty) || qty <= 0) {
    return { ok: false, error: "请输入大于 0 的有效数量" };
  }

  const recipient = (input.recipient ?? "").trim();
  if (input.type === "out" && !recipient) {
    return { ok: false, error: "出库登记必须填写领用人" };
  }

  const nowStamp = formatLocalDateTime(now);
  const occurredAt = normalizeDateTimeString(input.occurredAt, nowStamp);

  let targetItem: StockItem | undefined = input.itemId
    ? state.items.find((it) => it.id === input.itemId)
    : undefined;

  const trimmedName = (input.itemName ?? "").trim();
  if (!targetItem && trimmedName) {
    targetItem = findItemByName(state.items, trimmedName);
  }

  let createdItem = false;
  let nextItems = state.items;

  if (!targetItem) {
    if (!trimmedName) {
      return { ok: false, error: "请选择或输入物资名称" };
    }
    if (input.type === "out") {
      return {
        ok: false,
        error: `物资「${trimmedName}」尚未建档且当前库存为 0，请先入库或新建物资`,
      };
    }
    const newItem: StockItem = {
      id: makeId("stk"),
      name: trimmedName,
      spec: (input.spec ?? "").trim(),
      unit: (input.unit ?? "").trim() || "件",
      category: (input.category ?? "").trim() || "常规耗材",
      location: (input.location ?? "").trim(),
      initialStock: 0,
      minStock: Math.max(0, roundQty(Number(input.minStock ?? 0) || 0)),
      note: "",
      createdAt: nowStamp,
      updatedAt: nowStamp,
    };
    targetItem = newItem;
    createdItem = true;
    nextItems = [newItem, ...state.items];
  } else {
    // Check available stock on stock-out
    if (input.type === "out" && !input.allowNegativeStock) {
      const computed = computeStockLedger(state, now);
      const current = computed.itemsById.get(targetItem.id)?.currentStock ?? targetItem.initialStock;
      if (qty > current) {
        return {
          ok: false,
          error: `「${targetItem.name}」当前库存仅剩 ${formatQty(current)} ${targetItem.unit}，不足以出库 ${formatQty(qty)} ${targetItem.unit}`,
        };
      }
    }
    nextItems = state.items.map((it) =>
      it.id === targetItem!.id ? { ...it, updatedAt: nowStamp } : it
    );
  }

  const tx: StockTransaction = {
    id: makeId("tx"),
    itemId: targetItem.id,
    itemName: targetItem.name,
    type: input.type,
    quantity: qty,
    recipient,
    department: (input.department ?? "").trim(),
    occurredAt,
    note: (input.note ?? "").trim(),
    createdAt: `${nowStamp}:${String(now.getSeconds()).padStart(2, "0")}.${String(
      now.getMilliseconds()
    ).padStart(3, "0")}`,
  };

  return {
    ok: true,
    state: {
      version: 1,
      items: nextItems,
      transactions: [tx, ...state.transactions],
    },
    item: targetItem,
    transaction: tx,
    createdItem,
  };
}

export function upsertStockItem(
  state: StockLedgerState,
  input: UpsertStockItemInput,
  now: Date = new Date()
): MutationResult<{ item: StockItem; isNew: boolean }> {
  const name = input.name.trim();
  if (!name) {
    return { ok: false, error: "物资名称不能为空" };
  }
  const initialStock = roundQty(Number(input.initialStock));
  if (!Number.isFinite(initialStock) || initialStock < 0) {
    return { ok: false, error: "期初库存不能为负数" };
  }
  const minStock = roundQty(Number(input.minStock));
  if (!Number.isFinite(minStock) || minStock < 0) {
    return { ok: false, error: "安全库存预警值不能为负数" };
  }

  const conflict = state.items.find(
    (it) =>
      it.id !== input.id && it.name.trim().toLowerCase() === name.toLowerCase()
  );
  if (conflict) {
    return { ok: false, error: `已存在同名物资「${conflict.name}」，请区分名称或规格` };
  }

  const nowStamp = formatLocalDateTime(now);
  if (input.id) {
    const existing = state.items.find((it) => it.id === input.id);
    if (!existing) {
      return { ok: false, error: "未找到待编辑的物资记录" };
    }
    const updated: StockItem = {
      ...existing,
      name,
      spec: (input.spec ?? "").trim(),
      unit: (input.unit ?? "").trim() || "件",
      category: (input.category ?? "").trim() || "常规耗材",
      location: (input.location ?? "").trim(),
      initialStock,
      minStock,
      note: (input.note ?? "").trim(),
      updatedAt: nowStamp,
    };
    return {
      ok: true,
      state: {
        version: 1,
        items: state.items.map((it) => (it.id === updated.id ? updated : it)),
        transactions: state.transactions.map((tx) =>
          tx.itemId === updated.id ? { ...tx, itemName: updated.name } : tx
        ),
      },
      item: updated,
      isNew: false,
    };
  }

  const created: StockItem = {
    id: makeId("stk"),
    name,
    spec: (input.spec ?? "").trim(),
    unit: (input.unit ?? "").trim() || "件",
    category: (input.category ?? "").trim() || "常规耗材",
    location: (input.location ?? "").trim(),
    initialStock,
    minStock,
    note: (input.note ?? "").trim(),
    createdAt: nowStamp,
    updatedAt: nowStamp,
  };

  return {
    ok: true,
    state: {
      version: 1,
      items: [created, ...state.items],
      transactions: state.transactions,
    },
    item: created,
    isNew: true,
  };
}

export function updateTransaction(
  state: StockLedgerState,
  txId: string,
  patch: UpdateTransactionInput,
  now: Date = new Date()
): MutationResult<{ transaction: StockTransaction }> {
  const existing = state.transactions.find((t) => t.id === txId);
  if (!existing) {
    return { ok: false, error: "未找到对应的出入库记录" };
  }

  const nextItemId = patch.itemId ?? existing.itemId;
  const targetItem = state.items.find((it) => it.id === nextItemId);
  if (!targetItem) {
    return { ok: false, error: "关联物资不存在" };
  }

  const nextType = patch.type ?? existing.type;
  const nextQty =
    patch.quantity !== undefined ? roundQty(Number(patch.quantity)) : existing.quantity;
  if (!Number.isFinite(nextQty) || nextQty <= 0) {
    return { ok: false, error: "数量必须大于 0" };
  }

  const nextRecipient =
    patch.recipient !== undefined ? patch.recipient.trim() : existing.recipient;
  if (nextType === "out" && !nextRecipient) {
    return { ok: false, error: "出库记录必须填写领用人" };
  }

  const nextTx: StockTransaction = {
    ...existing,
    itemId: targetItem.id,
    itemName: targetItem.name,
    type: nextType,
    quantity: nextQty,
    recipient: nextRecipient,
    department:
      patch.department !== undefined ? patch.department.trim() : existing.department,
    occurredAt:
      patch.occurredAt !== undefined
        ? normalizeDateTimeString(patch.occurredAt, existing.occurredAt)
        : existing.occurredAt,
    note: patch.note !== undefined ? patch.note.trim() : existing.note,
  };

  const nextState: StockLedgerState = {
    version: 1,
    items: state.items,
    transactions: state.transactions.map((t) => (t.id === txId ? nextTx : t)),
  };

  if (!patch.allowNegativeStock) {
    const recomputed = computeStockLedger(nextState, now);
    const affectedIds = new Set([existing.itemId, targetItem.id]);
    for (const id of affectedIds) {
      const it = recomputed.itemsById.get(id);
      if (it && it.currentStock < 0) {
        return {
          ok: false,
          error: `修改后「${it.name}」结存库存将变为 ${formatQty(it.currentStock)} ${it.unit}（负库存），请先核对入库数量`,
        };
      }
    }
  }

  return {
    ok: true,
    state: nextState,
    transaction: nextTx,
  };
}

export function deleteTransaction(
  state: StockLedgerState,
  txId: string
): { state: StockLedgerState; removed: StockTransaction | null } {
  const removed = state.transactions.find((t) => t.id === txId) ?? null;
  if (!removed) return { state, removed: null };
  return {
    removed,
    state: {
      version: 1,
      items: state.items,
      transactions: state.transactions.filter((t) => t.id !== txId),
    },
  };
}

export function deleteStockItem(
  state: StockLedgerState,
  itemId: string
): { state: StockLedgerState; removedItem: StockItem | null; removedTxCount: number } {
  const removedItem = state.items.find((it) => it.id === itemId) ?? null;
  if (!removedItem) {
    return { state, removedItem: null, removedTxCount: 0 };
  }
  const remainingTx = state.transactions.filter((tx) => tx.itemId !== itemId);
  return {
    removedItem,
    removedTxCount: state.transactions.length - remainingTx.length,
    state: {
      version: 1,
      items: state.items.filter((it) => it.id !== itemId),
      transactions: remainingTx,
    },
  };
}
