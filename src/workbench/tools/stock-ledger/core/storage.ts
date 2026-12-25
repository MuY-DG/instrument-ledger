import type {
  StockItem,
  StockLedgerHubStats,
  StockLedgerState,
  StockTransaction,
} from "../types";
import { computeStockLedger, createEmptyLedgerState, roundQty } from "./engine";

export const STOCK_LEDGER_STORAGE_KEY = "workbench:stock-ledger:data:v1";
const MAX_ITEMS = 500;
const MAX_TRANSACTIONS = 5000;

function sanitizeItem(raw: unknown): StockItem | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = String(r.id ?? "").trim();
  const name = String(r.name ?? "").trim();
  if (!id || !name) return null;
  return {
    id,
    name,
    spec: String(r.spec ?? "").trim(),
    unit: String(r.unit ?? "").trim() || "件",
    category: String(r.category ?? "").trim() || "常规耗材",
    location: String(r.location ?? "").trim(),
    initialStock: Math.max(0, roundQty(Number(r.initialStock ?? 0) || 0)),
    minStock: Math.max(0, roundQty(Number(r.minStock ?? 0) || 0)),
    note: String(r.note ?? "").trim(),
    createdAt: String(r.createdAt ?? "").trim(),
    updatedAt: String(r.updatedAt ?? "").trim(),
  };
}

function sanitizeTx(raw: unknown): StockTransaction | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = String(r.id ?? "").trim();
  const itemId = String(r.itemId ?? "").trim();
  const type = r.type === "in" || r.type === "out" ? r.type : null;
  const quantity = roundQty(Number(r.quantity ?? 0));
  if (!id || !itemId || !type || !Number.isFinite(quantity) || quantity <= 0) {
    return null;
  }
  return {
    id,
    itemId,
    itemName: String(r.itemName ?? "").trim(),
    type,
    quantity,
    recipient: String(r.recipient ?? "").trim(),
    department: String(r.department ?? "").trim(),
    occurredAt: String(r.occurredAt ?? "").trim(),
    note: String(r.note ?? "").trim(),
    createdAt: String(r.createdAt ?? r.occurredAt ?? "").trim(),
  };
}

export function loadStockLedgerState(): StockLedgerState {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return createEmptyLedgerState();
    }
    const raw = window.localStorage.getItem(STOCK_LEDGER_STORAGE_KEY);
    if (!raw) return createEmptyLedgerState();
    const parsed = JSON.parse(raw) as Partial<StockLedgerState> | null;
    if (!parsed || typeof parsed !== "object") return createEmptyLedgerState();

    const items = Array.isArray(parsed.items)
      ? parsed.items
          .map(sanitizeItem)
          .filter((it): it is StockItem => Boolean(it))
          .slice(0, MAX_ITEMS)
      : [];
    const transactions = Array.isArray(parsed.transactions)
      ? parsed.transactions
          .map(sanitizeTx)
          .filter((tx): tx is StockTransaction => Boolean(tx))
          .slice(0, MAX_TRANSACTIONS)
      : [];

    return {
      version: 1,
      items,
      transactions,
    };
  } catch {
    return createEmptyLedgerState();
  }
}

export function saveStockLedgerState(state: StockLedgerState): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    const payload: StockLedgerState = {
      version: 1,
      items: state.items.slice(0, MAX_ITEMS),
      transactions: state.transactions.slice(0, MAX_TRANSACTIONS),
    };
    window.localStorage.setItem(STOCK_LEDGER_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage quota errors
  }
}

export function loadStockLedgerHubStats(): StockLedgerHubStats {
  const state = loadStockLedgerState();
  if (state.items.length === 0 && state.transactions.length === 0) {
    return { itemCount: 0, recordCount: 0, lowStockCount: 0 };
  }
  const computed = computeStockLedger(state);
  return {
    itemCount: computed.summary.itemCount,
    recordCount: computed.summary.recordCount,
    lowStockCount:
      computed.summary.lowStockCount +
      computed.summary.outOfStockCount +
      computed.summary.negativeStockCount,
  };
}
