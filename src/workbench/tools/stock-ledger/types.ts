export type StockTxType = "in" | "out";

export type StockHealthStatus = "normal" | "low" | "out_of_stock" | "negative";

export type StockSubViewTab = "register" | "inventory" | "recipients";

export type DateRangePreset = "all" | "today" | "last7d" | "thisMonth" | "custom";

export interface StockItem {
  id: string;
  name: string;
  spec: string;
  unit: string;
  category: string;
  location: string;
  /** Opening balance before any tracked transactions */
  initialStock: number;
  /** Low-stock warning threshold (0 disables warning) */
  minStock: number;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface StockTransaction {
  id: string;
  itemId: string;
  /** Snapshot of item name (kept synced on rename for portability & export) */
  itemName: string;
  type: StockTxType;
  quantity: number;
  /** Recipient (出库领用人) or handler (入库经办人) */
  recipient: string;
  department: string;
  /** Local timestamp formatted as "YYYY-MM-DD HH:mm" */
  occurredAt: string;
  note: string;
  /** Creation timestamp for deterministic ordering of same-minute records */
  createdAt: string;
}

export interface StockLedgerState {
  version: 1;
  items: StockItem[];
  transactions: StockTransaction[];
}

export interface ComputedStockItem extends StockItem {
  currentStock: number;
  totalIn: number;
  totalOut: number;
  txCount: number;
  lastRecipient: string;
  lastOutAt: string;
  lastInAt: string;
  lastTxAt: string;
  status: StockHealthStatus;
}

export interface ComputedStockTransaction extends StockTransaction {
  spec: string;
  unit: string;
  category: string;
  location: string;
  balanceBefore: number;
  balanceAfter: number;
  currentStock: number;
}

export interface RecipientItemBreakdown {
  itemId: string;
  itemName: string;
  unit: string;
  totalOutQty: number;
  count: number;
  lastOutAt: string;
}

export interface RecipientSummary {
  recipient: string;
  departments: string[];
  outCount: number;
  totalOutQty: number;
  distinctItems: number;
  lastOutAt: string;
  items: RecipientItemBreakdown[];
}

export interface StockLedgerSummary {
  itemCount: number;
  recordCount: number;
  totalStockQty: number;
  totalInQty: number;
  totalOutQty: number;
  todayInQty: number;
  todayOutQty: number;
  todayTxCount: number;
  lowStockCount: number;
  outOfStockCount: number;
  negativeStockCount: number;
}

export interface ComputedStockLedger {
  items: ComputedStockItem[];
  itemsById: Map<string, ComputedStockItem>;
  /** Sorted newest-first for display */
  transactions: ComputedStockTransaction[];
  summary: StockLedgerSummary;
  recipients: RecipientSummary[];
  recentRecipients: string[];
  categories: string[];
}

export interface RegisterTransactionInput {
  itemId?: string;
  itemName?: string;
  spec?: string;
  unit?: string;
  category?: string;
  location?: string;
  minStock?: number;
  type: StockTxType;
  quantity: number;
  recipient: string;
  department?: string;
  occurredAt?: string;
  note?: string;
  allowNegativeStock?: boolean;
}

export interface UpsertStockItemInput {
  id?: string;
  name: string;
  spec?: string;
  unit?: string;
  category?: string;
  location?: string;
  initialStock: number;
  minStock: number;
  note?: string;
}

export interface UpdateTransactionInput {
  itemId?: string;
  type?: StockTxType;
  quantity?: number;
  recipient?: string;
  department?: string;
  occurredAt?: string;
  note?: string;
  allowNegativeStock?: boolean;
}

export interface StockLedgerHubStats {
  itemCount: number;
  recordCount: number;
  lowStockCount: number;
}
