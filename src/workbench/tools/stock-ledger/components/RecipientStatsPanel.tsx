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
    <div className="space-y-4">
      <div className="rounded-2xl border border-zinc-200/90 dark:border-white/[0.09] bg-white dark:bg-[#111115] p-4 shadow-tactile flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-xl bg-sky-500/10 border border-sky-500/20 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
            <Users className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              领用人出库汇总与去向追溯（共 {recipients.length} 位领用人）
            </h3>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
              自动汇总每位领用人的累计出库次数、领用物资明细及最近领用时间，点击可直接跳转明细表
            </p>
          </div>
        </div>

        <SearchField
          value={query}
          onChange={setQuery}
          placeholder="搜索领用人、部门或领用物资..."
          icon={<Search className="h-3.5 w-3.5" />}
          className="w-60"
        />
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-200 dark:border-white/[0.1] py-16 text-center space-y-1.5">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            {recipients.length === 0
              ? "暂无出库领用记录"
              : "未找到匹配的领用人记录"}
          </p>
          <p className="text-[11px] text-zinc-400">
            在「出入库记录表」完成出库领用登记后，系统会自动生成按人员维度的领用台账。
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {filtered.map((rec) => (
            <div
              key={rec.recipient}
              className="rounded-2xl border border-zinc-200/90 dark:border-white/[0.09] bg-white dark:bg-[#111115] p-4 shadow-tactile flex flex-col justify-between gap-3"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="h-9 w-9 rounded-xl bg-zinc-100 dark:bg-white/[0.07] border border-zinc-200/80 dark:border-white/[0.08] flex items-center justify-center shrink-0 text-zinc-700 dark:text-zinc-200">
                      <User className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-zinc-950 dark:text-white truncate">
                        {rec.recipient}
                      </div>
                      <div className="text-[11px] text-zinc-400 truncate">
                        {rec.departments.length > 0
                          ? rec.departments.join(" / ")
                          : "未标注部门"}
                      </div>
                    </div>
                  </div>
                  <span className="shrink-0 px-2 py-0.5 rounded-full bg-rose-500/10 border border-rose-500/20 font-mono text-[10.5px] font-semibold text-rose-700 dark:text-rose-300 tabular-nums">
                    {rec.outCount} 次领用
                  </span>
                </div>

                {/* Stats Row */}
                <div className="grid grid-cols-2 gap-2 rounded-xl bg-zinc-50/90 dark:bg-white/[0.03] border border-zinc-100 dark:border-white/[0.05] px-3 py-2 text-[11px]">
                  <div>
                    <div className="text-zinc-400">涉及物资</div>
                    <div className="font-mono font-semibold text-zinc-900 dark:text-zinc-100 tabular-nums">
                      {rec.distinctItems} 种 · 共 {formatQty(rec.totalOutQty)}
                    </div>
                  </div>
                  <div>
                    <div className="text-zinc-400 inline-flex items-center gap-1">
                      <Clock className="h-2.5 w-2.5" />
                      <span>最近领用</span>
                    </div>
                    <div className="font-mono text-[10.5px] font-medium text-zinc-700 dark:text-zinc-300 tabular-nums">
                      {rec.lastOutAt}
                    </div>
                  </div>
                </div>

                {/* Top Items */}
                <div className="space-y-1.5">
                  <div className="text-[10.5px] font-medium text-zinc-400">
                    领用明细排行
                  </div>
                  <div className="space-y-1">
                    {rec.items.slice(0, 4).map((it) => (
                      <div
                        key={it.itemId}
                        className="flex items-center justify-between gap-2 text-[11.5px]"
                      >
                        <span className="text-zinc-700 dark:text-zinc-300 truncate">
                          {it.itemName}
                        </span>
                        <span className="shrink-0 font-mono tabular-nums text-rose-600 dark:text-rose-400 font-semibold">
                          -{formatQty(it.totalOutQty)} {it.unit}
                          <span className="text-zinc-400 font-normal ml-1">
                            ({it.count}次)
                          </span>
                        </span>
                      </div>
                    ))}
                    {rec.items.length > 4 && (
                      <div className="text-[10.5px] text-zinc-400">
                        + 其余 {rec.items.length - 4} 种物资…
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="pt-2.5 border-t border-zinc-100 dark:border-white/[0.06] flex items-center justify-end">
                <button
                  type="button"
                  onClick={() => onFilterByRecipient(rec.recipient)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
                >
                  <span>查看全部领用记录</span>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
