import React, { useMemo, useState } from "react";
import { ArrowUpRight, Clock, Search, User, Users } from "lucide-react";
import { SearchField } from "@/components/ui/FormControls";
import type { RecipientSummary } from "../types";
import { formatQty } from "../core/engine";

interface RecipientStatsPanelProps {
  recipients: readonly RecipientSummary[];
  onFilterByRecipient: (recipient: string) => void;
}

export const RecipientStatsPanel: React.FC<RecipientStatsPanelProps> = ({
  recipients,
  onFilterByRecipient,
}) => {
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return recipients;
    return recipients.filter((r) => {
      const hay = [
        r.recipient,
        ...r.departments,
        ...r.items.map((it) => it.itemName),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [recipients, query]);

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-zinc-200/85 dark:border-white/[0.08] bg-white dark:bg-[#111115] px-5 py-4 shadow-tactile flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-sky-500/10 border border-sky-500/20 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
            <Users className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-[15px] font-semibold text-zinc-950 dark:text-zinc-50">
              领用人出库汇总（共 {recipients.length} 位）
            </h3>
            <p className="text-[13px] text-zinc-500 dark:text-zinc-400 mt-0.5">
              按领用人汇总出库次数、物资明细及最近领用时间
            </p>
          </div>
        </div>

        <SearchField
          pill
          value={query}
          onChange={setQuery}
          placeholder="搜索领用人、部门或物资..."
          icon={<Search className="h-4 w-4" />}
          className="h-10 w-72 bg-[#fafafa] dark:bg-white/[0.04] shadow-none"
          inputClassName="text-[13.5px]"
        />
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-200 dark:border-white/[0.1] py-16 text-center space-y-2">
          <p className="text-[15px] font-medium text-zinc-600 dark:text-zinc-300">
            {recipients.length === 0
              ? "暂无出库领用记录"
              : "未找到匹配的领用人记录"}
          </p>
          <p className="text-[13px] text-zinc-400">
            在「出入库流水」完成出库登记后，系统会自动汇总领用去向。
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((rec) => (
            <div
              key={rec.recipient}
              className="rounded-2xl border border-zinc-200/85 dark:border-white/[0.08] bg-white dark:bg-[#111115] p-5 shadow-tactile flex flex-col justify-between gap-4"
            >
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="h-11 w-11 rounded-xl bg-zinc-100 dark:bg-white/[0.07] border border-zinc-200/80 dark:border-white/[0.08] flex items-center justify-center shrink-0 text-zinc-700 dark:text-zinc-200">
                      <User className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[16px] font-bold text-zinc-950 dark:text-white truncate">
                        {rec.recipient}
                      </div>
                      <div className="text-[12.5px] text-zinc-400 truncate mt-0.5">
                        {rec.departments.length > 0
                          ? rec.departments.join(" / ")
                          : "未标注部门"}
                      </div>
                    </div>
                  </div>
                  <span className="shrink-0 px-2.5 py-1 rounded-full bg-rose-500/10 border border-rose-500/20 font-mono text-[12px] font-semibold text-rose-700 dark:text-rose-300 tabular-nums">
                    {rec.outCount} 次领用
                  </span>
                </div>

                {/* Stats Row */}
                <div className="grid grid-cols-2 gap-3 rounded-xl bg-zinc-50/90 dark:bg-white/[0.03] border border-zinc-100 dark:border-white/[0.05] px-3.5 py-2.5 text-[12.5px]">
                  <div>
                    <div className="text-zinc-400">涉及物资</div>
                    <div className="font-mono text-[14px] font-bold text-zinc-900 dark:text-zinc-100 tabular-nums mt-0.5">
                      {rec.distinctItems} 种 · {formatQty(rec.totalOutQty)}
                    </div>
                  </div>
                  <div>
                    <div className="text-zinc-400 inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      <span>最近领用</span>
                    </div>
                    <div className="font-mono text-[12.5px] font-medium text-zinc-700 dark:text-zinc-300 tabular-nums mt-0.5">
                      {rec.lastOutAt}
                    </div>
                  </div>
                </div>

                {/* Top Items */}
                <div className="space-y-2">
                  <div className="text-[12px] font-medium text-zinc-400">
                    领用明细
                  </div>
                  <div className="space-y-1.5">
                    {rec.items.slice(0, 4).map((it) => (
                      <div
                        key={it.itemId}
                        className="flex items-center justify-between gap-2 text-[13.5px]"
                      >
                        <span className="text-zinc-700 dark:text-zinc-200 truncate">
                          {it.itemName}
                        </span>
                        <span className="shrink-0 font-mono tabular-nums text-rose-600 dark:text-rose-400 font-semibold">
                          -{formatQty(it.totalOutQty)} {it.unit}
                          <span className="text-zinc-400 font-normal text-[12px] ml-1">
                            ({it.count}次)
                          </span>
                        </span>
                      </div>
                    ))}
                    {rec.items.length > 4 && (
                      <div className="text-[12px] text-zinc-400">
                        + 其余 {rec.items.length - 4} 种物资…
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-zinc-100 dark:border-white/[0.06] flex items-center justify-end">
                <button
                  type="button"
                  onClick={() => onFilterByRecipient(rec.recipient)}
                  className="inline-flex items-center gap-1.5 text-[13.5px] font-medium text-sky-600 dark:text-sky-400 hover:underline"
                >
                  <span>查看领用明细</span>
                  <ArrowUpRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
