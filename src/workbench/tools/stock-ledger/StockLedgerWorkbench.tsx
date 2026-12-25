import React, { useCallback, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Boxes,
  Check,
  ClipboardCopy,
  FileSpreadsheet,
  Package,
  Sparkles,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { isTauriEnvironment } from "@/lib/themeTransition";
import { SPRING_SNAPPY, TAP_SCALE, TAP_SCALE_SUBTLE } from "@/lib/motion";
import { confirmDialog } from "@/components/ConfirmDialog";
import type { WorkbenchToolProps } from "../../types";
import {
  pickSpreadsheetFileInTauri,
  saveExportBlob,
} from "../../desktopBridge";
import type {
  ComputedStockItem,
  ComputedStockTransaction,
  DateRangePreset,
  RegisterTransactionInput,
  StockLedgerState,
  StockSubViewTab,
  StockTxType,
  UpdateTransactionInput,
  UpsertStockItemInput,
} from "./types";
import {
  computeStockLedger,
  createEmptyLedgerState,
  deleteStockItem,
  deleteTransaction,
  formatQty,
  isTimestampInDateRange,
  registerTransaction,
  updateTransaction,
  upsertStockItem,
} from "./core/engine";
import { loadStockLedgerState, saveStockLedgerState } from "./core/storage";
import { createSampleStockLedgerState } from "./core/presets";
import {
  buildStockLedgerExcelBlob,
  buildStockSummaryText,
  importStockSpreadsheet,
} from "./core/export";
import { QuickRegisterPanel } from "./components/QuickRegisterPanel";
import { LedgerTablePanel } from "./components/LedgerTablePanel";
import { InventoryOverviewPanel } from "./components/InventoryOverviewPanel";
import { RecipientStatsPanel } from "./components/RecipientStatsPanel";
import {
  ItemEditorModal,
  QuickActionModal,
  TransactionEditModal,
} from "./components/StockModals";

export const StockLedgerWorkbench: React.FC<WorkbenchToolProps> = ({
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<StockSubViewTab>("register");
  const [ledgerState, setLedgerState] = useState<StockLedgerState>(() =>
    loadStockLedgerState()
  );

  // Filters for 出入库记录表
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | StockTxType>("all");
  const [itemFilter, setItemFilter] = useState<string>("all");
  const [datePreset, setDatePreset] = useState<DateRangePreset>("all");
  const [customStartDate, setCustomStartDate] = useState("");
  const [customEndDate, setCustomEndDate] = useState("");

  // Modals state
  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<ComputedStockItem | null>(null);
  const [quickActionTarget, setQuickActionTarget] = useState<{
    item: ComputedStockItem;
    type: StockTxType;
  } | null>(null);
  const [editingTx, setEditingTx] = useState<ComputedStockTransaction | null>(null);

  // Action feedback state
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [importingExcel, setImportingExcel] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const commitState = useCallback((next: StockLedgerState) => {
    setLedgerState(next);
    saveStockLedgerState(next);
  }, []);

  const computed = useMemo(
    () => computeStockLedger(ledgerState),
    [ledgerState]
  );

  const filteredTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return computed.transactions.filter((tx) => {
      if (typeFilter !== "all" && tx.type !== typeFilter) return false;
      if (itemFilter !== "all" && tx.itemId !== itemFilter) return false;
      if (
        !isTimestampInDateRange(
          tx.occurredAt,
          datePreset,
          customStartDate,
          customEndDate
        )
      ) {
        return false;
      }
      if (!q) return true;
      const hay = [
        tx.itemName,
        tx.spec,
        tx.recipient,
        tx.department,
        tx.note,
        tx.occurredAt,
        tx.type === "in" ? "入库" : "出库",
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [
    computed.transactions,
    searchQuery,
    typeFilter,
    itemFilter,
    datePreset,
    customStartDate,
    customEndDate,
  ]);

  const handleResetFilters = useCallback(() => {
    setSearchQuery("");
    setTypeFilter("all");
    setItemFilter("all");
    setDatePreset("all");
    setCustomStartDate("");
    setCustomEndDate("");
  }, []);

  const handleRegisterTransaction = useCallback(
    (input: RegisterTransactionInput): boolean => {
      const res = registerTransaction(ledgerState, input);
      if (!res.ok) {
        onNotify(res.error, "error");
        return false;
      }
      commitState(res.state);
      const actionLabel = res.transaction.type === "in" ? "入库" : "出库";
      const extra = res.createdItem ? "（已自动建档）" : "";
      onNotify(
        `已登记${actionLabel}：${res.item.name} ${
          res.transaction.type === "in" ? "+" : "-"
        }${formatQty(res.transaction.quantity)} ${res.item.unit}${extra}`,
        "success"
      );
      return true;
    },
    [ledgerState, commitState, onNotify]
  );

  const handleSaveItem = useCallback(
    (input: UpsertStockItemInput): boolean => {
      const res = upsertStockItem(ledgerState, input);
      if (!res.ok) {
        onNotify(res.error, "error");
        return false;
      }
      commitState(res.state);
      onNotify(
        res.isNew
          ? `已新增物资：${res.item.name}`
          : `已更新物资档案：${res.item.name}`,
        "success"
      );
      return true;
    },
    [ledgerState, commitState, onNotify]
  );

  const handleUpdateTransaction = useCallback(
    (txId: string, patch: UpdateTransactionInput): boolean => {
      const res = updateTransaction(ledgerState, txId, patch);
      if (!res.ok) {
        onNotify(res.error, "error");
        return false;
      }
      commitState(res.state);
      onNotify("已更新该条出入库记录并重算结存", "success");
      return true;
    },
    [ledgerState, commitState, onNotify]
  );

  const handleDeleteTransaction = useCallback(
    async (tx: ComputedStockTransaction) => {
      const preview = deleteTransaction(ledgerState, tx.id);
      const recomputed = computeStockLedger(preview.state);
      const itemAfter = recomputed.itemsById.get(tx.itemId);
      const negativeWarn =
        itemAfter && itemAfter.currentStock < 0
          ? `\n\n注意：删除后「${itemAfter.name}」的结存库存将变为 ${formatQty(itemAfter.currentStock)} ${itemAfter.unit}（负库存）。`
          : "";

      const ok = await confirmDialog({
        title: "删除出入库记录",
        description: `确定删除「${tx.itemName}」于 ${tx.occurredAt} 的${
          tx.type === "in" ? "入库" : "出库"
        }记录（${tx.type === "in" ? "+" : "-"}${formatQty(tx.quantity)} ${
          tx.unit
        }）？删除后将自动重新核算结存库存。${negativeWarn}`,
        confirmText: "确认删除",
        cancelText: "取消",
        destructive: true,
      });
      if (!ok) return;
      commitState(preview.state);
      onNotify("已删除该条出入库记录", "success");
    },
    [ledgerState, commitState, onNotify]
  );

  const handleDeleteItem = useCallback(
    async (item: ComputedStockItem) => {
      const ok = await confirmDialog({
        title: `删除物资「${item.name}」`,
        description:
          item.txCount > 0
            ? `该物资下共有 ${item.txCount} 条历史出入库流水，删除后物资档案与相关记录将一并移除且无法恢复。`
            : "确定从库存台账中删除该物资档案？",
        confirmText: "确认删除",
        cancelText: "取消",
        destructive: true,
      });
      if (!ok) return;
      const res = deleteStockItem(ledgerState, item.id);
      commitState(res.state);
      if (itemFilter === item.id) setItemFilter("all");
      onNotify(`已删除物资「${item.name}」`, "success");
    },
    [ledgerState, commitState, itemFilter, onNotify]
  );

  const handleLoadSampleData = useCallback(async () => {
    if (ledgerState.items.length > 0 || ledgerState.transactions.length > 0) {
      const ok = await confirmDialog({
        title: "载入实验室示例台账",
        description:
          "当前台账已有数据，载入示例台账将覆盖现有本地记录（建议先导出 Excel 备份）。确定继续吗？",
        confirmText: "覆盖并载入",
        cancelText: "取消",
        destructive: true,
      });
      if (!ok) return;
    }
    const sample = createSampleStockLedgerState();
    commitState(sample);
    handleResetFilters();
    onNotify(
      `已载入示例台账（${sample.items.length} 种物资 · ${sample.transactions.length} 条流水）`,
      "success"
    );
  }, [ledgerState, commitState, handleResetFilters, onNotify]);

  const handleClearAll = useCallback(async () => {
    if (ledgerState.items.length === 0 && ledgerState.transactions.length === 0) {
      return;
    }
    const ok = await confirmDialog({
      title: "清空全部出入库记录与库存",
      description: `当前共有 ${computed.summary.itemCount} 种物资与 ${computed.summary.recordCount} 条出入库记录，清空后无法恢复。建议先点击「导出 Excel」备份。`,
      confirmText: "确认清空",
      cancelText: "取消",
      destructive: true,
      holdToConfirm: true,
    });
    if (!ok) return;
    commitState(createEmptyLedgerState());
    handleResetFilters();
    onNotify("已清空全部出入库台账数据", "success");
  }, [ledgerState, computed.summary, commitState, handleResetFilters, onNotify]);

  const handleCopySummary = useCallback(async () => {
    const text = buildStockSummaryText(computed, filteredTransactions);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSummary(true);
      onNotify("已复制出入库台账与库存摘要", "success");
      window.setTimeout(() => setCopiedSummary(false), 1600);
    } catch {
      onNotify("复制失败，请检查系统剪贴板权限", "error");
    }
  }, [computed, filteredTransactions, onNotify]);

  const handleExportExcel = useCallback(async () => {
    if (exportingExcel) return;
    setExportingExcel(true);
    try {
      const blob = await buildStockLedgerExcelBlob(
        computed,
        filteredTransactions
      );
      const dateTag = new Date().toISOString().slice(0, 10);
      const res = await saveExportBlob(
        blob,
        `物资出入库记录表_${dateTag}.xlsx`,
        "导出物资出入库记录表 Excel"
      );
      if (res.status === "saved") {
        onNotify("已导出 2-Sheet 物资出入库记录表 Excel", "success");
      }
    } catch (err) {
      onNotify(
        `导出失败：${err instanceof Error ? err.message : "未知错误"}`,
        "error"
      );
    } finally {
      setExportingExcel(false);
    }
  }, [exportingExcel, computed, filteredTransactions, onNotify]);

  const processImportFile = useCallback(
    async (file: File) => {
      setImportingExcel(true);
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const res = await importStockSpreadsheet(ledgerState, file.name, bytes);
        if (res.addedItems === 0 && res.addedTransactions === 0) {
          onNotify(
            "未识别到可导入的物资或出入库记录，请确认表头包含「名称」列",
            "error"
          );
          return;
        }
        commitState(res.nextState);
        onNotify(
          `导入完成：新增 ${res.addedItems} 种物资、${res.addedTransactions} 条出入库记录`,
          "success"
        );
      } catch (err) {
        onNotify(
          `导入失败：${err instanceof Error ? err.message : "文件格式不支持"}`,
          "error"
        );
      } finally {
        setImportingExcel(false);
      }
    },
    [ledgerState, commitState, onNotify]
  );

  const handleTriggerImport = useCallback(async () => {
    if (importingExcel) return;
    if (isTauriEnvironment()) {
      const tauriFile = await pickSpreadsheetFileInTauri(
        "导入物资出入库表格 (Excel / CSV)"
      );
      if (tauriFile) {
        await processImportFile(tauriFile);
      }
      return;
    }
    fileInputRef.current?.click();
  }, [importingExcel, processImportFile]);

  const alertCount =
    computed.summary.lowStockCount +
    computed.summary.outOfStockCount +
    computed.summary.negativeStockCount;

  const TABS: Array<{
    id: StockSubViewTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
    badgeAlert?: boolean;
  }> = [
    {
      id: "register",
      label: "出入库记录表",
      icon: ArrowLeftRight,
      badge: computed.summary.recordCount,
    },
    {
      id: "inventory",
      label: "物资库存总览",
      icon: Boxes,
      badge: computed.summary.itemCount,
      badgeAlert: alertCount > 0,
    },
    {
      id: "recipients",
      label: "领用人统计",
      icon: Users,
      badge: computed.recipients.length,
    },
  ];

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white dark:bg-[#09090b] overflow-hidden">
      {/* Hidden browser file input fallback for Excel/CSV import */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.csv,.tsv,.txt"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void processImportFile(f);
        }}
      />

      {/* Top Sub-navigation & Export Bar */}
      <div className="px-4 sm:px-5 py-2.5 border-b border-zinc-200/80 dark:border-white/[0.07] bg-[#fafaf9] dark:bg-white/[0.015] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        {/* Animated Sub-view Pill Tabs */}
        <div className="inline-flex items-center p-0.5 rounded-lg bg-zinc-200/65 dark:bg-white/[0.05] border border-zinc-200/80 dark:border-white/[0.06] overflow-x-auto max-w-full">
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <motion.button
                key={t.id}
                type="button"
                whileTap={TAP_SCALE_SUBTLE}
                onClick={() => setSubTab(t.id)}
                className={cn(
                  "relative inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11.5px] font-medium whitespace-nowrap transition-colors",
                  active
                    ? "text-zinc-950 dark:text-white"
                    : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
                )}
              >
                {active && (
                  <motion.span
                    layoutId="stock-ledger-subtab-pill"
                    transition={SPRING_SNAPPY}
                    className="absolute inset-0 rounded-md bg-white dark:bg-white/[0.11] shadow-tactile"
                  />
                )}
                <Icon className="relative z-10 h-3.5 w-3.5 shrink-0" />
                <span className="relative z-10">{t.label}</span>
                {typeof t.badge === "number" && t.badge > 0 && (
                  <span
                    className={cn(
                      "relative z-10 px-1.5 py-0.2 rounded-full font-mono text-[10px]",
                      t.badgeAlert
                        ? "bg-amber-500/18 text-amber-700 dark:text-amber-300"
                        : "bg-sky-500/15 text-sky-700 dark:text-sky-300"
                    )}
                  >
                    {t.badge}
                  </span>
                )}
              </motion.button>
            );
          })}
        </div>

        {/* Right: Demo / Import / Copy / Export / Clear */}
        <div className="flex flex-wrap items-center gap-2">
          <motion.button
            type="button"
            whileTap={TAP_SCALE}
            onClick={handleLoadSampleData}
            title="载入实验室常见耗材与量具配件示例台账"
            className="btn-tactile hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-zinc-200/95 dark:border-white/[0.1] bg-white dark:bg-[#141418] text-[11.5px] font-medium text-zinc-700 dark:text-zinc-200 hover:border-zinc-300 dark:hover:border-white/[0.2] shadow-tactile"
          >
            <Sparkles className="h-3.5 w-3.5 text-sky-500" />
            <span>示例台账</span>
          </motion.button>

          <motion.button
            type="button"
            whileTap={TAP_SCALE}
            disabled={importingExcel}
            onClick={handleTriggerImport}
            title="导入 Excel (.xlsx) 或 CSV 出入库表 / 库存清单"
            className="btn-tactile inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-zinc-200/95 dark:border-white/[0.1] bg-white dark:bg-[#141418] text-[11.5px] font-medium text-zinc-700 dark:text-zinc-200 hover:border-zinc-300 dark:hover:border-white/[0.2] shadow-tactile disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5 text-zinc-400" />
            <span>{importingExcel ? "导入中..." : "导入"}</span>
          </motion.button>

          <motion.button
            type="button"
            whileTap={TAP_SCALE}
            onClick={handleCopySummary}
            className="btn-tactile inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-zinc-200/95 dark:border-white/[0.1] bg-white dark:bg-[#141418] text-[11.5px] font-medium text-zinc-700 dark:text-zinc-200 hover:border-zinc-300 dark:hover:border-white/[0.2] shadow-tactile"
          >
            {copiedSummary ? (
              <Check className="h-3.5 w-3.5 text-emerald-500" />
            ) : (
              <ClipboardCopy className="h-3.5 w-3.5 text-zinc-400" />
            )}
            <span>{copiedSummary ? "已复制" : "复制摘要"}</span>
          </motion.button>

          <motion.button
            type="button"
            whileTap={TAP_SCALE}
            disabled={exportingExcel}
            onClick={handleExportExcel}
            className="btn-sheen inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 dark:bg-white dark:hover:bg-zinc-200 text-white dark:text-zinc-950 text-[11.5px] font-medium shadow-tactile-primary disabled:opacity-50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            <span>导出 Excel</span>
          </motion.button>

          {(computed.summary.itemCount > 0 || computed.summary.recordCount > 0) && (
            <button
              type="button"
              onClick={handleClearAll}
              title="清空全部本地出入库数据"
              className="p-1.5 rounded-lg border border-zinc-200/90 dark:border-white/[0.1] bg-white dark:bg-[#141418] text-zinc-400 hover:text-rose-500 hover:border-rose-300 dark:hover:border-rose-500/40 transition-colors"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Main Scrollable Body */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5">
        <div className="max-w-7xl mx-auto space-y-4">
          {/* 4-Card KPI Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-2xl border border-zinc-200/90 dark:border-white/[0.09] bg-white dark:bg-[#111115] px-4 py-3 shadow-tactile">
              <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
                <span>在册物资种类</span>
                <Package className="h-3.5 w-3.5 text-sky-500" />
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="font-mono text-xl font-bold tabular-nums text-zinc-950 dark:text-white">
                  {computed.summary.itemCount}
                </span>
                {alertCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => setSubTab("inventory")}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-500/12 text-amber-700 dark:text-amber-300 text-[10.5px] font-medium hover:bg-amber-500/20 transition-colors"
                  >
                    <AlertTriangle className="h-2.5 w-2.5" />
                    <span>{alertCount} 项预警/缺货</span>
                  </button>
                ) : (
                  <span className="text-[11px] text-zinc-400">全部库存健康</span>
                )}
              </div>
            </div>

            <div className="rounded-2xl border border-zinc-200/90 dark:border-white/[0.09] bg-white dark:bg-[#111115] px-4 py-3 shadow-tactile">
              <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
                <span>当前总库存</span>
                <Boxes className="h-3.5 w-3.5 text-indigo-500" />
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="font-mono text-xl font-bold tabular-nums text-zinc-950 dark:text-white">
                  {formatQty(computed.summary.totalStockQty)}
                </span>
                <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                  流水 {computed.summary.recordCount} 笔
                </span>
              </div>
            </div>

            <div className="rounded-2xl border border-zinc-200/90 dark:border-white/[0.09] bg-white dark:bg-[#111115] px-4 py-3 shadow-tactile">
              <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
                <span>累计入库</span>
                <ArrowDownToLine className="h-3.5 w-3.5 text-emerald-500" />
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="font-mono text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                  +{formatQty(computed.summary.totalInQty)}
                </span>
                <span className="font-mono text-[11px] text-emerald-600/80 dark:text-emerald-400/80 tabular-nums">
                  今日 +{formatQty(computed.summary.todayInQty)}
                </span>
              </div>
            </div>

            <div className="rounded-2xl border border-zinc-200/90 dark:border-white/[0.09] bg-white dark:bg-[#111115] px-4 py-3 shadow-tactile">
              <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400">
                <span>累计出库</span>
                <ArrowUpFromLine className="h-3.5 w-3.5 text-rose-500" />
              </div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="font-mono text-xl font-bold tabular-nums text-rose-600 dark:text-rose-400">
                  -{formatQty(computed.summary.totalOutQty)}
                </span>
                <span className="font-mono text-[11px] text-rose-600/80 dark:text-rose-400/80 tabular-nums">
                  今日 -{formatQty(computed.summary.todayOutQty)}
                </span>
              </div>
            </div>
          </div>

          {/* Sub-view Content */}
          {subTab === "register" && (
            <div className="space-y-4">
              <QuickRegisterPanel
                items={computed.items}
                recentRecipients={computed.recentRecipients}
                onSubmit={handleRegisterTransaction}
                onOpenNewItemModal={() => {
                  setEditingItem(null);
                  setItemModalOpen(true);
                }}
              />

              <LedgerTablePanel
                items={computed.items}
                transactions={filteredTransactions}
                totalTxCount={computed.transactions.length}
                searchQuery={searchQuery}
                onChangeSearchQuery={setSearchQuery}
                typeFilter={typeFilter}
                onChangeTypeFilter={setTypeFilter}
                itemFilter={itemFilter}
                onChangeItemFilter={setItemFilter}
                datePreset={datePreset}
                onChangeDatePreset={setDatePreset}
                customStartDate={customStartDate}
                onChangeCustomStartDate={setCustomStartDate}
                customEndDate={customEndDate}
                onChangeCustomEndDate={setCustomEndDate}
                onResetFilters={handleResetFilters}
                onEditTransaction={(tx) => setEditingTx(tx)}
                onDeleteTransaction={handleDeleteTransaction}
                onLoadSampleData={handleLoadSampleData}
              />
            </div>
          )}

          {subTab === "inventory" && (
            <InventoryOverviewPanel
              items={computed.items}
              categories={computed.categories}
              onAddItem={() => {
                setEditingItem(null);
                setItemModalOpen(true);
              }}
              onEditItem={(it) => {
                setEditingItem(it);
                setItemModalOpen(true);
              }}
              onDeleteItem={handleDeleteItem}
              onQuickAction={(item, type) => setQuickActionTarget({ item, type })}
              onViewItemLogs={(itemId) => {
                handleResetFilters();
                setItemFilter(itemId);
                setSubTab("register");
              }}
              onLoadSampleData={handleLoadSampleData}
            />
          )}

          {subTab === "recipients" && (
            <RecipientStatsPanel
              recipients={computed.recipients}
              onFilterByRecipient={(recipient) => {
                handleResetFilters();
                setSearchQuery(recipient);
                setTypeFilter("out");
                setSubTab("register");
              }}
            />
          )}
        </div>
      </div>

      {/* Modals */}
      <ItemEditorModal
        open={itemModalOpen}
        editingItem={editingItem}
        onClose={() => {
          setItemModalOpen(false);
          setEditingItem(null);
        }}
        onSave={handleSaveItem}
      />

      <QuickActionModal
        item={quickActionTarget?.item ?? null}
        type={quickActionTarget?.type ?? "out"}
        recentRecipients={computed.recentRecipients}
        onClose={() => setQuickActionTarget(null)}
        onSubmit={handleRegisterTransaction}
      />

      <TransactionEditModal
        tx={editingTx}
        items={computed.items}
        onClose={() => setEditingTx(null)}
        onSave={handleUpdateTransaction}
      />
    </div>
  );
};
