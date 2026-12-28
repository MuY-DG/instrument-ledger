import React, { useMemo, useState } from "react";
import { motion } from "motion/react";
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  CheckCircle2,
  Edit3,
  History,
  MapPin,
  Package,
  Plus,
  Search,
  Sparkles,
  Tag,
  Trash2,
  XCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { TAP_SCALE } from "@/lib/motion";
import {
  PrecisionSelect,
  SearchField,
  type SelectOption,
} from "@/components/ui/FormControls";
import type { ComputedStockItem, StockHealthStatus, StockTxType } from "../types";
import { formatQty } from "../core/engine";

interface InventoryOverviewPanelProps {
  items: readonly ComputedStockItem[];
  categories: readonly string[];
  onAddItem: () => void;
  onEditItem: (item: ComputedStockItem) => void;
  onDeleteItem: (item: ComputedStockItem) => void;
  onQuickAction: (item: ComputedStockItem, type: StockTxType) => void;
  onViewItemLogs: (itemId: string) => void;
  onLoadSampleData: () => void;
}

export const InventoryOverviewPanel: React.FC<InventoryOverviewPanelProps> = ({
  items,
  categories,
  onAddItem,
  onEditItem,
  onDeleteItem,
  onQuickAction,
  onViewItemLogs,
  onLoadSampleData,
}) => {
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "alert" | StockHealthStatus>(
    "all"
  );
  const [categoryFilter, setCategoryFilter] = useState("all");

  const categoryOptions = useMemo<SelectOption<string>[]>(
    () => [
      { value: "all", label: "全部分类" },
      ...categories.map((c) => ({ value: c, label: c })),
    ],
    [categories]
  );

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((it) => {
      if (categoryFilter !== "all" && it.category !== categoryFilter) return false;
      if (statusFilter === "alert") {
        if (it.status === "normal") return false;
      } else if (statusFilter !== "all" && it.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      const hay = [
        it.name,
        it.spec,
        it.category,
        it.location,
        it.lastRecipient,
        it.note,
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [items, query, statusFilter, categoryFilter]);

  const statusCounts = useMemo(() => {
    let normal = 0;
    let alert = 0;
    for (const it of items) {
      if (it.status === "normal") normal += 1;
      else alert += 1;
    }
    return { normal, alert };
  }, [items]);

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-zinc-200/85 dark:border-white/[0.08] bg-white dark:bg-[#111115] shadow-tactile overflow-hidden">
        {/* Clean Spacious Single-Row Toolbar */}
        <div className="px-5 py-4 border-b border-zinc-100 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
            <SearchField
              pill
              value={query}
              onChange={setQuery}
              placeholder="搜索物资名称、规格、库位、领用人..."
              icon={<Search className="h-4 w-4" />}
              className="h-10 flex-1 min-w-[220px] max-w-md bg-[#fafafa] dark:bg-white/[0.04] shadow-none"
              inputClassName="text-[13.5px]"
            />

            <div className="inline-flex items-center p-1 rounded-xl bg-zinc-100/90 dark:bg-white/[0.05] border border-zinc-200/75 dark:border-white/[0.07]">
              {(
                [
                  { id: "all" as const, label: `全部 (${items.length})` },
                  { id: "normal" as const, label: `正常 (${statusCounts.normal})` },
                  { id: "alert" as const, label: `预警 (${statusCounts.alert})` },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setStatusFilter(opt.id)}
                  className={cn(
                    "h-8 px-3 rounded-lg text-[13px] font-medium transition-colors",
                    statusFilter === opt.id
                      ? "bg-white dark:bg-white/[0.12] text-zinc-950 dark:text-white shadow-hairline font-semibold"
                      : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200"
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {categories.length > 0 && (
              <PrecisionSelect
                pill
                size="md"
                value={categoryFilter}
                onChange={setCategoryFilter}
                options={categoryOptions}
                icon={<Tag className="h-4 w-4" />}
                className="h-10 min-w-[138px] bg-[#fafafa] text-[13px] shadow-none dark:bg-white/[0.04]"
              />
            )}
          </div>

          <motion.button
            type="button"
            whileTap={TAP_SCALE}
            onClick={onAddItem}
            className="btn-sheen inline-flex h-10 items-center gap-2 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-white dark:hover:bg-zinc-200 text-white dark:text-zinc-950 text-[13.5px] font-semibold shadow-tactile-primary"
          >
            <Plus className="h-4 w-4" />
            <span>新增物资</span>
          </motion.button>
        </div>

        {/* Table */}
        {filteredItems.length === 0 ? (
          <div className="py-16 px-6 text-center space-y-3.5">
            <div className="h-12 w-12 rounded-2xl bg-sky-500/10 border border-sky-500/20 text-sky-600 dark:text-sky-400 flex items-center justify-center mx-auto">
              <Package className="h-6 w-6" />
            </div>
            {items.length === 0 ? (
              <>
                <div className="space-y-1.5">
                  <p className="text-[16px] font-semibold text-zinc-900 dark:text-zinc-100">
                    尚未建立任何物资库存档案
                  </p>
                  <p className="text-[13.5px] text-zinc-500 dark:text-zinc-400">
                    点击右上角「新增物资」建立台账，或在「出入库流水」中直接入库自动建档。
                  </p>
                </div>
                <div className="flex items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={onAddItem}
                    className="btn-tactile inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 text-[13.5px] font-semibold"
                  >
                    <Plus className="h-4 w-4" />
                    <span>新增首个物资</span>
                  </button>
                  <button
                    type="button"
                    onClick={onLoadSampleData}
                    className="btn-tactile inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-zinc-200 dark:border-white/[0.12] bg-zinc-50 dark:bg-white/[0.05] text-[13.5px] font-medium text-zinc-700 dark:text-zinc-200"
                  >
                    <Sparkles className="h-4 w-4 text-sky-500" />
                    <span>载入示例台账</span>
                  </button>
                </div>
              </>
            ) : (
              <p className="text-[14px] text-zinc-500 dark:text-zinc-400">
                未找到符合筛选条件的物资
              </p>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-zinc-200/80 dark:border-white/[0.07] bg-[#fafafa] dark:bg-white/[0.025] text-[13px] font-semibold text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                  <th className="py-3.5 pl-5 pr-3.5">物资名称 / 规格</th>
                  <th className="py-3.5 px-3.5 text-right">当前库存</th>
                  <th className="py-3.5 px-3 text-center">状态</th>
                  <th className="py-3.5 px-3.5 text-right">累计入 / 出</th>
                  <th className="py-3.5 px-3.5 text-right">安全线</th>
                  <th className="py-3.5 px-3.5">最近领用</th>
                  <th className="py-3.5 pl-2 pr-5 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 dark:divide-white/[0.05] text-[14px]">
                {filteredItems.map((it) => {
                  const statusBadge =
                    it.status === "negative"
                      ? {
                          label: "负库存",
                          cls: "bg-rose-500/15 border-rose-500/30 text-rose-700 dark:text-rose-300",
                          icon: XCircle,
                        }
                      : it.status === "out_of_stock"
                        ? {
                            label: "已缺货",
                            cls: "bg-rose-500/10 border-rose-500/20 text-rose-700 dark:text-rose-300",
                            icon: XCircle,
                          }
                        : it.status === "low"
                          ? {
                              label: "低库存",
                              cls: "bg-amber-500/12 border-amber-500/25 text-amber-700 dark:text-amber-300",
                              icon: AlertTriangle,
                            }
                          : {
                              label: "正常",
                              cls: "bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-300",
                              icon: CheckCircle2,
                            };
                  const StatusIcon = statusBadge.icon;

                  return (
                    <tr
                      key={it.id}
                      className="group hover:bg-zinc-50/90 dark:hover:bg-white/[0.025] transition-colors"
                    >
                      <td className="py-4 pl-5 pr-3.5 min-w-[220px] max-w-[320px]">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-[14.5px] text-zinc-950 dark:text-zinc-50 truncate">
                            {it.name}
                          </span>
                          {it.category && (
                            <span className="shrink-0 px-2 py-0.5 rounded-md bg-zinc-100 dark:bg-white/[0.07] text-[11.5px] text-zinc-500 dark:text-zinc-400">
                              {it.category}
                            </span>
                          )}
                        </div>
                        {(it.spec || it.location) && (
                          <div className="flex items-center gap-2.5 text-[12.5px] text-zinc-400 dark:text-zinc-500 mt-1 truncate">
                            {it.spec && <span className="truncate">{it.spec}</span>}
                            {it.location && (
                              <span className="inline-flex items-center gap-1 shrink-0">
                                <MapPin className="h-3 w-3" />
                                <span>{it.location}</span>
                              </span>
                            )}
                          </div>
                        )}
                      </td>

                      {/* 当前库存 */}
                      <td className="py-4 px-3.5 text-right font-mono tabular-nums whitespace-nowrap">
                        <span
                          className={cn(
                            "text-[17px] font-bold",
                            it.status === "out_of_stock" || it.status === "negative"
                              ? "text-rose-600 dark:text-rose-400"
                              : it.status === "low"
                                ? "text-amber-600 dark:text-amber-400"
                                : "text-zinc-950 dark:text-white"
                          )}
                        >
                          {formatQty(it.currentStock)}
                        </span>
                        <span className="ml-1 text-[12.5px] text-zinc-400">
                          {it.unit}
                        </span>
                      </td>

                      {/* 状态 */}
                      <td className="py-4 px-3 text-center whitespace-nowrap">
                        <span
                          className={cn(
                            "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[12.5px] font-medium",
                            statusBadge.cls
                          )}
                        >
                          <StatusIcon className="h-3.5 w-3.5" />
                          <span>{statusBadge.label}</span>
                        </span>
                      </td>

                      {/* 累计入 / 出（合并简洁展示） */}
                      <td className="py-4 px-3.5 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="inline-flex items-center gap-2.5 text-[13.5px] font-semibold">
                          <span className="text-emerald-600 dark:text-emerald-400">
                            +{formatQty(it.totalIn)}
                          </span>
                          <span className="text-zinc-300 dark:text-zinc-700">/</span>
                          <span className="text-rose-600 dark:text-rose-400">
                            -{formatQty(it.totalOut)}
                          </span>
                        </div>
                        {it.initialStock > 0 && (
                          <div className="text-[12px] text-zinc-400 mt-0.5">
                            期初 {formatQty(it.initialStock)}
                          </div>
                        )}
                      </td>

                      {/* 安全线 */}
                      <td className="py-4 px-3.5 text-right font-mono text-[13.5px] tabular-nums text-zinc-400 whitespace-nowrap">
                        {it.minStock > 0 ? formatQty(it.minStock) : "—"}
                      </td>

                      {/* 最近领用人 / 时间 */}
                      <td className="py-4 px-3.5 whitespace-nowrap">
                        {it.lastRecipient ? (
                          <div>
                            <div className="font-medium text-[13.5px] text-zinc-800 dark:text-zinc-200">
                              {it.lastRecipient}
                            </div>
                            <div className="font-mono text-[12px] text-zinc-400 tabular-nums mt-0.5">
                              {it.lastOutAt}
                            </div>
                          </div>
                        ) : (
                          <span className="text-[13px] text-zinc-400">暂无领用</span>
                        )}
                      </td>

                      {/* 快捷操作 */}
                      <td className="py-4 pl-2 pr-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onQuickAction(it, "in")}
                            className="btn-tactile inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[13px] font-semibold transition-colors"
                            title="对该物资快速入库"
                          >
                            <ArrowDownToLine className="h-3.5 w-3.5" />
                            <span>入库</span>
                          </button>
                          <button
                            type="button"
                            disabled={it.currentStock <= 0}
                            onClick={() => onQuickAction(it, "out")}
                            className="btn-tactile inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-35 disabled:pointer-events-none text-rose-700 dark:text-rose-300 text-[13px] font-semibold transition-colors"
                            title={
                              it.currentStock <= 0
                                ? "库存为 0，无法出库"
                                : "对该物资快速出库领用"
                            }
                          >
                            <ArrowUpFromLine className="h-3.5 w-3.5" />
                            <span>出库</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onViewItemLogs(it.id)}
                            title={`查看「${it.name}」的出入库流水 (${it.txCount} 条)`}
                            className="grid size-8 place-items-center rounded-lg text-zinc-400 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-sky-500/10 transition-colors"
                          >
                            <History className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onEditItem(it)}
                            title="编辑物资档案"
                            className="grid size-8 place-items-center rounded-lg text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-white/[0.08] transition-colors"
                          >
                            <Edit3 className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteItem(it)}
                            title="删除物资及关联流水"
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
    </div>
  );
};
