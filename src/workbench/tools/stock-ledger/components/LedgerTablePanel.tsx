import React, { useMemo } from "react";
import { motion } from "motion/react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Calendar,
  Edit3,
  Package,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { SPRING_SNAPPY, TAP_SCALE_SUBTLE } from "@/lib/motion";
import {
  PrecisionSelect,
  SearchField,
  type SelectOption,
} from "@/components/ui/FormControls";
import type {
  ComputedStockItem,
  ComputedStockTransaction,
  DateRangePreset,
  StockTxType,
} from "../types";
import { formatQty, roundQty } from "../core/engine";

interface LedgerTablePanelProps {
  items: readonly ComputedStockItem[];
  transactions: readonly ComputedStockTransaction[];
  totalTxCount: number;
  searchQuery: string;
  onChangeSearchQuery: (q: string) => void;
  typeFilter: "all" | StockTxType;
  onChangeTypeFilter: (t: "all" | StockTxType) => void;
  itemFilter: string;
  onChangeItemFilter: (itemId: string) => void;
  datePreset: DateRangePreset;
  onChangeDatePreset: (p: DateRangePreset) => void;
  customStartDate: string;
  onChangeCustomStartDate: (d: string) => void;
  customEndDate: string;
  onChangeCustomEndDate: (d: string) => void;
  onResetFilters: () => void;
  onEditTransaction: (tx: ComputedStockTransaction) => void;
  onDeleteTransaction: (tx: ComputedStockTransaction) => void;
  onLoadSampleData: () => void;
}

const DATE_PRESET_OPTIONS: ReadonlyArray<SelectOption<DateRangePreset>> = [
  { value: "all", label: "全部时间" },
  { value: "today", label: "今日" },
  { value: "last7d", label: "近 7 天" },
  { value: "thisMonth", label: "本月" },
  { value: "custom", label: "自定义范围" },
];

export const LedgerTablePanel: React.FC<LedgerTablePanelProps> = ({
  items,
  transactions,
  totalTxCount,
  searchQuery,
  onChangeSearchQuery,
  typeFilter,
  onChangeTypeFilter,
  itemFilter,
  onChangeItemFilter,
  datePreset,
  onChangeDatePreset,
  customStartDate,
  onChangeCustomStartDate,
  customEndDate,
  onChangeCustomEndDate,
  onResetFilters,
  onEditTransaction,
  onDeleteTransaction,
  onLoadSampleData,
}) => {
  const itemOptions = useMemo<SelectOption<string>[]>(
    () => [
      { value: "all", label: "全部物资", hint: `${items.length} 种` },
      ...items.map((it) => ({
        value: it.id,
        label: it.name,
        hint: `存 ${formatQty(it.currentStock)} ${it.unit}`,
      })),
    ],
    [items]
  );

  const hasActiveFilter =
    Boolean(searchQuery.trim()) ||
    typeFilter !== "all" ||
    itemFilter !== "all" ||
    datePreset !== "all";

  const filteredTotals = useMemo(() => {
    let totalIn = 0;
    let totalOut = 0;
    for (const tx of transactions) {
      if (tx.type === "in") totalIn = roundQty(totalIn + tx.quantity);
      else totalOut = roundQty(totalOut + tx.quantity);
    }
    return { totalIn, totalOut };
  }, [transactions]);

  return (
    <div className="rounded-2xl border border-zinc-200/85 dark:border-white/[0.08] bg-white dark:bg-[#111115] shadow-tactile overflow-hidden">
      {/* Unified Single-Row Filter Toolbar */}
      <div className="px-5 py-4 border-b border-zinc-100 dark:border-white/[0.06] space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <SearchField
            pill
            value={searchQuery}
            onChange={onChangeSearchQuery}
            placeholder="搜索名称、规格、领用人、部门或备注..."
            icon={<Search className="h-4 w-4" />}
            className="h-10 flex-1 min-w-[220px] max-w-md bg-[#fafafa] dark:bg-white/[0.04] shadow-none"
            inputClassName="text-[13.5px]"
          />

          {/* Type Filter */}
          <div className="inline-flex items-center p-1 rounded-xl bg-zinc-100/90 dark:bg-white/[0.05] border border-zinc-200/75 dark:border-white/[0.07]">
            {(
              [
                ["all", "全部"],
                ["in", "入库"],
                ["out", "出库"],
              ] as const
            ).map(([val, label]) => {
              const active = typeFilter === val;
              return (
                <motion.button
                  key={val}
                  type="button"
                  whileTap={TAP_SCALE_SUBTLE}
                  onClick={() => onChangeTypeFilter(val)}
                  className={cn(
                    "relative h-8 px-3 rounded-lg text-[13px] font-medium transition-colors",
                    active
                      ? "text-zinc-950 dark:text-white font-semibold"
                      : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200"
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="stock-type-filter-pill"
                      transition={SPRING_SNAPPY}
                      className="absolute inset-0 rounded-lg bg-white dark:bg-white/[0.12] shadow-hairline"
                    />
                  )}
                  <span className="relative z-10">{label}</span>
                </motion.button>
              );
            })}
          </div>

          <PrecisionSelect
            pill
            size="md"
            value={itemFilter}
            onChange={onChangeItemFilter}
            options={itemOptions}
            icon={<Package className="h-4 w-4" />}
            className="h-10 min-w-[164px] max-w-[230px] bg-[#fafafa] text-[13px] shadow-none dark:bg-white/[0.04]"
          />

          <PrecisionSelect
            pill
            size="md"
            value={datePreset}
            onChange={onChangeDatePreset}
            options={DATE_PRESET_OPTIONS}
            icon={<Calendar className="h-4 w-4" />}
            className="h-10 min-w-[132px] bg-[#fafafa] text-[13px] shadow-none dark:bg-white/[0.04]"
          />

          {hasActiveFilter && (
            <button
              type="button"
              onClick={onResetFilters}
              className="btn-tactile inline-flex h-10 items-center gap-1.5 px-3.5 rounded-full bg-zinc-100 hover:bg-zinc-200/80 dark:bg-white/[0.08] text-[13px] font-medium text-zinc-600 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>重置</span>
            </button>
          )}

          <div className="ml-auto flex items-center gap-3 text-[13px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
            <span>
              共 <b className="text-zinc-900 dark:text-zinc-100">{transactions.length}</b>
              {totalTxCount !== transactions.length ? ` / ${totalTxCount}` : ""} 条
            </span>
            {transactions.length > 0 && hasActiveFilter && (
              <>
                <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                  +{formatQty(filteredTotals.totalIn)}
                </span>
                <span className="text-rose-600 dark:text-rose-400 font-medium">
                  -{formatQty(filteredTotals.totalOut)}
                </span>
              </>
            )}
          </div>
        </div>

        {/* Custom Date Range Inputs (only shown when 自定义范围 is selected) */}
        {datePreset === "custom" && (
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <span className="text-[12.5px] text-zinc-500 dark:text-zinc-400">
              自定义时间段：
            </span>
            <input
              type="date"
              value={customStartDate}
              onChange={(e) => onChangeCustomStartDate(e.target.value)}
              className="precision-field h-9 rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] px-3 font-mono text-[13px] text-zinc-800 dark:text-zinc-200"
            />
            <span className="text-[13px] text-zinc-400">至</span>
            <input
              type="date"
              value={customEndDate}
              onChange={(e) => onChangeCustomEndDate(e.target.value)}
              className="precision-field h-9 rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04] px-3 font-mono text-[13px] text-zinc-800 dark:text-zinc-200"
            />
          </div>
        )}
      </div>

      {/* Table Body */}
      {transactions.length === 0 ? (
        <div className="py-16 px-6 text-center space-y-3.5">
          <div className="h-12 w-12 rounded-2xl bg-sky-500/10 border border-sky-500/20 text-sky-600 dark:text-sky-400 flex items-center justify-center mx-auto">
            <Package className="h-6 w-6" />
          </div>
          {totalTxCount === 0 ? (
            <>
              <div className="space-y-1.5">
                <p className="text-[16px] font-semibold text-zinc-900 dark:text-zinc-100">
                  暂无出入库记录
                </p>
                <p className="text-[13.5px] text-zinc-500 dark:text-zinc-400 max-w-md mx-auto leading-relaxed">
                  在上方选择「入库登记」输入物资名称与数量即可快速建档，或先载入实验室示例台账体验。
                </p>
              </div>
              <div className="pt-1 flex items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={onLoadSampleData}
                  className="btn-tactile inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-zinc-50 hover:bg-zinc-100 dark:bg-white/[0.05] dark:hover:bg-white/[0.1] text-[13.5px] font-medium text-zinc-700 dark:text-zinc-200"
                >
                  <Sparkles className="h-4 w-4 text-sky-500" />
                  <span>载入示例台账</span>
                </button>
              </div>
            </>
          ) : (
            <div className="space-y-2.5">
              <p className="text-[14.5px] font-medium text-zinc-600 dark:text-zinc-300">
                当前筛选条件下没有匹配的出入库记录
              </p>
              <button
                type="button"
                onClick={onResetFilters}
                className="btn-tactile inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-zinc-100 hover:bg-zinc-200/80 dark:bg-white/[0.08] text-[13.5px] font-medium text-zinc-700 dark:text-zinc-200"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>清除筛选条件</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-zinc-200/80 dark:border-white/[0.07] bg-[#fafafa] dark:bg-white/[0.025] text-[13px] font-semibold text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                <th className="py-3.5 pl-5 pr-3.5">时间</th>
                <th className="py-3.5 px-3 text-center">类型</th>
                <th className="py-3.5 px-3.5">物资名称</th>
                <th className="py-3.5 px-3.5 text-right">变动数量</th>
                <th className="py-3.5 px-3.5 text-right">库存结存</th>
                <th className="py-3.5 px-3.5">领用人</th>
                <th className="py-3.5 px-3.5">备注</th>
                <th className="py-3.5 pl-2 pr-5 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100 dark:divide-white/[0.05] text-[14px]">
              {transactions.map((tx) => {
                const isIn = tx.type === "in";
                return (
                  <tr
                    key={tx.id}
                    className="group hover:bg-zinc-50/90 dark:hover:bg-white/[0.025] transition-colors"
                  >
                    {/* 领用 / 登记时间 */}
                    <td className="py-4 pl-5 pr-3.5 font-mono text-[13px] tabular-nums text-zinc-600 dark:text-zinc-300 whitespace-nowrap">
                      {tx.occurredAt}
                    </td>

                    {/* 类型 */}
                    <td className="py-4 px-3 text-center whitespace-nowrap">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[12.5px] font-semibold border",
                          isIn
                            ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-300"
                            : "bg-rose-500/10 border-rose-500/20 text-rose-700 dark:text-rose-300"
                        )}
                      >
                        {isIn ? (
                          <ArrowDownToLine className="h-3.5 w-3.5" />
                        ) : (
                          <ArrowUpFromLine className="h-3.5 w-3.5" />
                        )}
                        <span>{isIn ? "入库" : "出库"}</span>
                      </span>
                    </td>

                    {/* 名称 */}
                    <td className="py-4 px-3.5 min-w-[180px] max-w-[290px]">
                      <div className="font-semibold text-[14.5px] text-zinc-900 dark:text-zinc-50 truncate">
                        {tx.itemName}
                      </div>
                      {(tx.spec || tx.location) && (
                        <div className="text-[12.5px] text-zinc-400 dark:text-zinc-500 truncate mt-0.5">
                          {[tx.spec, tx.location].filter(Boolean).join(" · ")}
                        </div>
                      )}
                    </td>

                    {/* 变动数量 */}
                    <td className="py-4 px-3.5 text-right font-mono tabular-nums whitespace-nowrap">
                      <span
                        className={cn(
                          "text-[15px] font-bold",
                          isIn
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-rose-600 dark:text-rose-400"
                        )}
                      >
                        {isIn ? "+" : "-"}
                        {formatQty(tx.quantity)}{" "}
                        <span className="text-[12.5px] font-normal opacity-80">
                          {tx.unit}
                        </span>
                      </span>
                    </td>

                    {/* 库存（结存） */}
                    <td className="py-4 px-3.5 text-right font-mono tabular-nums whitespace-nowrap">
                      <div
                        className={cn(
                          "text-[15px] font-bold",
                          tx.balanceAfter < 0
                            ? "text-rose-600 dark:text-rose-400"
                            : tx.balanceAfter === 0
                              ? "text-amber-600 dark:text-amber-400"
                              : "text-zinc-900 dark:text-zinc-100"
                        )}
                      >
                        {formatQty(tx.balanceAfter)}{" "}
                        <span className="text-[12.5px] font-normal text-zinc-400">
                          {tx.unit}
                        </span>
                      </div>
                      <div className="text-[12px] text-zinc-400 mt-0.5">
                        原 {formatQty(tx.balanceBefore)}
                      </div>
                    </td>

                    {/* 领用人 */}
                    <td className="py-4 px-3.5 whitespace-nowrap">
                      {tx.recipient ? (
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-zinc-800 dark:text-zinc-200">
                            {tx.recipient}
                          </span>
                          {tx.department && (
                            <span className="px-2 py-0.5 rounded-md bg-zinc-100 dark:bg-white/[0.07] text-[12px] text-zinc-500 dark:text-zinc-400">
                              {tx.department}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-zinc-400">—</span>
                      )}
                    </td>

                    {/* 备注 */}
                    <td className="py-4 px-3.5 max-w-[240px]">
                      <span
                        title={tx.note}
                        className="block truncate text-[13.5px] text-zinc-500 dark:text-zinc-400"
                      >
                        {tx.note || "—"}
                      </span>
                    </td>

                    {/* 操作 */}
                    <td className="py-4 pl-2 pr-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1 opacity-75 group-hover:opacity-100 transition-opacity">
                        <button
                          type="button"
                          onClick={() => onEditTransaction(tx)}
                          title="编辑该条出入库记录"
                          className="grid size-8 place-items-center rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-white/[0.08] transition-colors"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteTransaction(tx)}
                          title="删除该条记录并自动重算库存"
                          className="grid size-8 place-items-center rounded-lg text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
