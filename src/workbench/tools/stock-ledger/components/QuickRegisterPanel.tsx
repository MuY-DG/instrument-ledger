import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion } from "motion/react";
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  ChevronDown,
  ChevronUp,
  Clock,
  PackagePlus,
  Plus,
  RefreshCw,
  User,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { SPRING_SNAPPY, TAP_SCALE, TAP_SCALE_SUBTLE } from "@/lib/motion";
import { Collapsible } from "@/components/ui/MotionPrimitives";
import type {
  ComputedStockItem,
  RegisterTransactionInput,
  StockTxType,
} from "../types";
import {
  formatLocalDateTime,
  formatQty,
  fromDateTimeLocalValue,
  roundQty,
  toDateTimeLocalValue,
} from "../core/engine";
import { COMMON_DEPARTMENTS, COMMON_UNITS } from "../core/presets";

interface QuickRegisterPanelProps {
  items: readonly ComputedStockItem[];
  recentRecipients: readonly string[];
  onSubmit: (input: RegisterTransactionInput) => boolean;
  onOpenNewItemModal: () => void;
}

export const QuickRegisterPanel: React.FC<QuickRegisterPanelProps> = ({
  items,
  recentRecipients,
  onSubmit,
  onOpenNewItemModal,
}) => {
  const [expanded, setExpanded] = useState(true);
  const [txType, setTxType] = useState<StockTxType>(() =>
    items.length > 0 ? "out" : "in"
  );
  const [itemNameInput, setItemNameInput] = useState("");
  const [selectedItemId, setSelectedItemId] = useState<string>("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(-1);
  const [dropdownPos, setDropdownPos] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const [quantityText, setQuantityText] = useState("1");
  const [recipient, setRecipient] = useState("");
  const [department, setDepartment] = useState("");
  const [occurredAtLocal, setOccurredAtLocal] = useState(() =>
    toDateTimeLocalValue(formatLocalDateTime())
  );
  const [note, setNote] = useState("");
  const [newUnit, setNewUnit] = useState("件");
  const [newSpec, setNewSpec] = useState("");

  const comboRef = useRef<HTMLDivElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const updateDropdownPos = useCallback(() => {
    const el = nameInputRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    setDropdownPos({
      top: rect.bottom + 4,
      left: rect.left,
      width: Math.max(rect.width, 260),
    });
  }, []);

  useLayoutEffect(() => {
    if (!dropdownOpen) return;
    updateDropdownPos();
    const onScrollOrResize = () => updateDropdownPos();
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [dropdownOpen, updateDropdownPos]);

  // Close item suggestion popover on outside click
  useEffect(() => {
    if (!dropdownOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        comboRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setDropdownOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [dropdownOpen]);

  // Resolve currently matched existing item
  const matchedItem = useMemo(() => {
    if (selectedItemId) {
      const byId = items.find((it) => it.id === selectedItemId);
      if (byId && byId.name === itemNameInput.trim()) return byId;
    }
    const key = itemNameInput.trim().toLowerCase();
    if (!key) return undefined;
    return items.find((it) => it.name.trim().toLowerCase() === key);
  }, [items, selectedItemId, itemNameInput]);

  const filteredSuggestions = useMemo(() => {
    const q = itemNameInput.trim().toLowerCase();
    if (!q) return items.slice(0, 12);
    return items
      .filter((it) => {
        const hay = `${it.name} ${it.spec} ${it.category} ${it.location}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 12);
  }, [items, itemNameInput]);

  const parsedQty = useMemo(() => {
    const n = roundQty(Number(quantityText));
    return Number.isFinite(n) && n > 0 ? n : 0;
  }, [quantityText]);

  const projectedBalance = useMemo(() => {
    if (!matchedItem) {
      return txType === "in" ? parsedQty : -parsedQty;
    }
    return txType === "in"
      ? roundQty(matchedItem.currentStock + parsedQty)
      : roundQty(matchedItem.currentStock - parsedQty);
  }, [matchedItem, txType, parsedQty]);

  const isInsufficientOut =
    txType === "out" &&
    Boolean(matchedItem) &&
    parsedQty > 0 &&
    parsedQty > (matchedItem?.currentStock ?? 0);

  const isCreatingNewOnIn =
    txType === "in" && Boolean(itemNameInput.trim()) && !matchedItem;

  const isUnknownOnOut =
    txType === "out" && Boolean(itemNameInput.trim()) && !matchedItem;

  const handleRefreshNow = () => {
    setOccurredAtLocal(toDateTimeLocalValue(formatLocalDateTime()));
  };

  const handlePickSuggestion = (item: ComputedStockItem) => {
    setSelectedItemId(item.id);
    setItemNameInput(item.name);
    setDropdownOpen(false);
    setHighlightIdx(-1);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const ok = onSubmit({
      itemId: matchedItem?.id,
      itemName: itemNameInput.trim(),
      spec: isCreatingNewOnIn ? newSpec.trim() : undefined,
      unit: isCreatingNewOnIn ? newUnit.trim() || "件" : undefined,
      type: txType,
      quantity: parsedQty,
      recipient: recipient.trim(),
      department: department.trim(),
      occurredAt: fromDateTimeLocalValue(occurredAtLocal),
      note: note.trim(),
    });
    if (ok) {
      setQuantityText("1");
      setNote("");
      setNewSpec("");
      setOccurredAtLocal(toDateTimeLocalValue(formatLocalDateTime()));
      if (isCreatingNewOnIn) {
        setSelectedItemId("");
        setItemNameInput("");
      }
    }
  };

  const isOut = txType === "out";

  return (
    <div className="rounded-2xl border border-zinc-200/90 dark:border-white/[0.09] bg-white dark:bg-[#111115] shadow-tactile">
      {/* Panel Header with Out/In Mode Switcher & Live Stock Preview */}
      <div className="px-4 py-3 border-b border-zinc-100 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="inline-flex items-center p-0.5 rounded-lg bg-zinc-200/65 dark:bg-white/[0.06] border border-zinc-200/80 dark:border-white/[0.07]">
            {(
              [
                {
                  id: "out" as const,
                  label: "出库领用 (-)",
                  icon: ArrowUpFromLine,
                  activeCls: "text-rose-700 dark:text-rose-300",
                },
                {
                  id: "in" as const,
                  label: "入库登记 (+)",
                  icon: ArrowDownToLine,
                  activeCls: "text-emerald-700 dark:text-emerald-300",
                },
              ] as const
            ).map((m) => {
              const Icon = m.icon;
              const active = txType === m.id;
              return (
                <motion.button
                  key={m.id}
                  type="button"
                  whileTap={TAP_SCALE_SUBTLE}
                  onClick={() => {
                    setTxType(m.id);
                    if (!expanded) setExpanded(true);
                  }}
                  className={cn(
                    "relative inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold transition-colors",
                    active
                      ? m.activeCls
                      : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="stock-tx-mode-pill"
                      transition={SPRING_SNAPPY}
                      className="absolute inset-0 rounded-md bg-white dark:bg-white/[0.12] shadow-tactile"
                    />
                  )}
                  <Icon className="relative z-10 h-3.5 w-3.5" />
                  <span className="relative z-10">{m.label}</span>
                </motion.button>
              );
            })}
          </div>

          {/* Live Stock Projection Pill */}
          {matchedItem && (
            <div
              className={cn(
                "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11.5px] font-mono tabular-nums border",
                isInsufficientOut
                  ? "bg-rose-500/10 border-rose-500/25 text-rose-700 dark:text-rose-300"
                  : isOut
                    ? "bg-amber-500/10 border-amber-500/20 text-amber-800 dark:text-amber-300"
                    : "bg-emerald-500/10 border-emerald-500/20 text-emerald-800 dark:text-emerald-300"
              )}
            >
              {isInsufficientOut && <AlertTriangle className="h-3.5 w-3.5 shrink-0" />}
              <span>
                当前库存 <b>{formatQty(matchedItem.currentStock)}</b> {matchedItem.unit}
              </span>
              {parsedQty > 0 && (
                <>
                  <span className="opacity-50">→</span>
                  <span>
                    变动后{" "}
                    <b>
                      {formatQty(projectedBalance)} {matchedItem.unit}
                    </b>
                    {isInsufficientOut ? "（库存不足）" : ""}
                  </span>
                </>
              )}
            </div>
          )}

          {isCreatingNewOnIn && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-500/10 border border-sky-500/20 text-sky-700 dark:text-sky-300 text-[11px] font-medium">
              <PackagePlus className="h-3.5 w-3.5" />
              <span>新物资 · 提交后自动建档并入库</span>
            </span>
          )}

          {isUnknownOnOut && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-700 dark:text-rose-300 text-[11px] font-medium">
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>未找到该物资，请先选择已有物资或切换入库建档</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenNewItemModal}
            className="btn-tactile inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-200/90 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.03] hover:bg-zinc-100 dark:hover:bg-white/[0.07] text-[11.5px] font-medium text-zinc-700 dark:text-zinc-200"
          >
            <Plus className="h-3.5 w-3.5 text-sky-500" />
            <span>新建物资档</span>
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.06] transition-colors"
            title={expanded ? "收起快捷登记面板" : "展开快捷登记面板"}
          >
            {expanded ? (
              <ChevronUp className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </button>
        </div>
      </div>

      {/* Form Body */}
      <Collapsible open={expanded}>
        <form onSubmit={handleFormSubmit} className="p-4 space-y-3">
          {/* Primary Row: 名称 / 数量 / 领用人 / 领用时间 */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            {/* 1. 物资名称 (Combobox) */}
            <div ref={comboRef} className="md:col-span-4 space-y-1 relative">
              <label className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 flex items-center justify-between">
                <span>
                  物资名称 <span className="text-rose-500">*</span>
                </span>
                {matchedItem?.spec && (
                  <span className="font-mono text-[10px] text-zinc-400 truncate max-w-[140px]">
                    {matchedItem.spec}
                  </span>
                )}
              </label>
              <input
                ref={nameInputRef}
                type="text"
                value={itemNameInput}
                onFocus={() => {
                  setDropdownOpen(true);
                  setHighlightIdx(-1);
                }}
                onChange={(e) => {
                  setItemNameInput(e.target.value);
                  setSelectedItemId("");
                  setDropdownOpen(true);
                  setHighlightIdx(-1);
                }}
                onKeyDown={(e) => {
                  if (!dropdownOpen || filteredSuggestions.length === 0) return;
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setHighlightIdx(
                      (i) => (i + 1) % filteredSuggestions.length
                    );
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setHighlightIdx(
                      (i) =>
                        (i - 1 + filteredSuggestions.length) %
                        filteredSuggestions.length
                    );
                  } else if (
                    e.key === "Enter" &&
                    highlightIdx >= 0 &&
                    filteredSuggestions[highlightIdx]
                  ) {
                    e.preventDefault();
                    handlePickSuggestion(filteredSuggestions[highlightIdx]);
                  } else if (e.key === "Escape") {
                    setDropdownOpen(false);
                  }
                }}
                placeholder={
                  isOut
                    ? "点击选择或搜索已有物资..."
                    : "选择已有物资，或直接输入新物资名称..."
                }
                className="precision-field w-full h-9 rounded-lg border border-zinc-200/95 dark:border-white/[0.1] bg-zinc-50/50 dark:bg-white/[0.03] px-3 text-xs text-zinc-900 dark:text-white placeholder-zinc-400"
              />
            </div>

            {/* 2. 数量 (入库 / 出库) */}
            <div className="md:col-span-2 space-y-1">
              <label className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 flex items-center justify-between">
                <span>
                  {isOut ? "出库数量" : "入库数量"}{" "}
                  <span className="text-rose-500">*</span>
                </span>
                <span className="font-mono text-[10px] text-zinc-400">
                  {matchedItem ? matchedItem.unit : newUnit || "件"}
                </span>
              </label>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min="0.0001"
                  step="any"
                  value={quantityText}
                  onChange={(e) => setQuantityText(e.target.value)}
                  className={cn(
                    "precision-field w-full h-9 rounded-lg border bg-zinc-50/50 dark:bg-white/[0.03] px-2.5 font-mono text-xs font-semibold tabular-nums text-zinc-900 dark:text-white",
                    isInsufficientOut
                      ? "border-rose-400 dark:border-rose-500/60 text-rose-600 dark:text-rose-400"
                      : "border-zinc-200/95 dark:border-white/[0.1]"
                  )}
                />
                <div className="flex flex-col gap-0.5 shrink-0">
                  {[1, 5].map((step) => (
                    <button
                      key={step}
                      type="button"
                      onClick={() =>
                        setQuantityText((prev) =>
                          String(roundQty((Number(prev) || 0) + step))
                        )
                      }
                      className="px-1.5 py-0.5 rounded bg-zinc-100 hover:bg-zinc-200/80 dark:bg-white/[0.07] dark:hover:bg-white/[0.13] font-mono text-[9.5px] font-medium text-zinc-600 dark:text-zinc-300 leading-none"
                    >
                      +{step}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* 3. 领用人 / 经办人 */}
            <div className="md:col-span-3 space-y-1">
              <label className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 flex items-center gap-1">
                <User className="h-3 w-3 text-zinc-400" />
                <span>
                  {isOut ? "领用人" : "经办人 / 入库人"}
                  {isOut && <span className="text-rose-500 ml-0.5">*</span>}
                </span>
              </label>
              <input
                type="text"
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
                placeholder={isOut ? "请输入领用人姓名..." : "可选，如采购/库管姓名"}
                className="precision-field w-full h-9 rounded-lg border border-zinc-200/95 dark:border-white/[0.1] bg-zinc-50/50 dark:bg-white/[0.03] px-3 text-xs text-zinc-900 dark:text-white placeholder-zinc-400"
              />
            </div>

            {/* 4. 领用时间登记 */}
            <div className="md:col-span-3 space-y-1">
              <label className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 flex items-center justify-between">
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3 text-zinc-400" />
                  <span>{isOut ? "领用时间" : "入库时间"}</span>
                </span>
                <button
                  type="button"
                  onClick={handleRefreshNow}
                  className="inline-flex items-center gap-0.5 text-[10.5px] text-sky-600 dark:text-sky-400 hover:underline"
                  title="填充当前精确时间"
                >
                  <RefreshCw className="h-2.5 w-2.5" />
                  <span>此刻</span>
                </button>
              </label>
              <input
                type="datetime-local"
                value={occurredAtLocal}
                onChange={(e) => setOccurredAtLocal(e.target.value)}
                className="precision-field w-full h-9 rounded-lg border border-zinc-200/95 dark:border-white/[0.1] bg-zinc-50/50 dark:bg-white/[0.03] px-2.5 font-mono text-[11.5px] tabular-nums text-zinc-900 dark:text-white"
              />
            </div>
          </div>

          {/* Quick-pick Recent Recipients Chips */}
          {recentRecipients.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[10.5px] text-zinc-400 shrink-0">
                常用{isOut ? "领用人" : "经办人"}：
              </span>
              {recentRecipients.slice(0, 8).map((person) => (
                <button
                  key={person}
                  type="button"
                  onClick={() => setRecipient(person)}
                  className={cn(
                    "px-2 py-0.5 rounded-full text-[11px] border transition-colors",
                    recipient.trim() === person
                      ? "bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 border-zinc-900 dark:border-white font-medium"
                      : "bg-zinc-50 dark:bg-white/[0.04] border-zinc-200/80 dark:border-white/[0.08] text-zinc-600 dark:text-zinc-300 hover:border-zinc-300 dark:hover:border-white/[0.18]"
                  )}
                >
                  {person}
                </button>
              ))}
            </div>
          )}

          {/* Secondary Row: Inline New-item Unit/Spec (only if new on stock-in) + Department + Note + Submit */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end pt-0.5">
            {isCreatingNewOnIn && (
              <>
                <div className="md:col-span-2 space-y-1">
                  <label className="text-[11px] font-medium text-sky-600 dark:text-sky-400">
                    新物资单位
                  </label>
                  <input
                    type="text"
                    list="stock-common-units"
                    value={newUnit}
                    onChange={(e) => setNewUnit(e.target.value)}
                    placeholder="件/个/盒"
                    className="precision-field w-full h-8 rounded-lg border border-sky-300/80 dark:border-sky-500/35 bg-sky-50/40 dark:bg-sky-500/[0.06] px-2.5 text-xs text-zinc-900 dark:text-white"
                  />
                  <datalist id="stock-common-units">
                    {COMMON_UNITS.map((u) => (
                      <option key={u} value={u} />
                    ))}
                  </datalist>
                </div>
                <div className="md:col-span-2 space-y-1">
                  <label className="text-[11px] font-medium text-sky-600 dark:text-sky-400">
                    规格型号（选填）
                  </label>
                  <input
                    type="text"
                    value={newSpec}
                    onChange={(e) => setNewSpec(e.target.value)}
                    placeholder="如：M2×20"
                    className="precision-field w-full h-8 rounded-lg border border-sky-300/80 dark:border-sky-500/35 bg-sky-50/40 dark:bg-sky-500/[0.06] px-2.5 text-xs text-zinc-900 dark:text-white"
                  />
                </div>
              </>
            )}

            <div
              className={cn(
                "space-y-1",
                isCreatingNewOnIn ? "md:col-span-2" : "md:col-span-3"
              )}
            >
              <label className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                部门 / 产线（选填）
              </label>
              <input
                type="text"
                list="stock-common-depts"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="如：IQC / 实验室"
                className="precision-field w-full h-8 rounded-lg border border-zinc-200/95 dark:border-white/[0.1] bg-zinc-50/50 dark:bg-white/[0.03] px-2.5 text-xs text-zinc-900 dark:text-white placeholder-zinc-400"
              />
              <datalist id="stock-common-depts">
                {COMMON_DEPARTMENTS.map((d) => (
                  <option key={d} value={d} />
                ))}
              </datalist>
            </div>

            <div
              className={cn(
                "space-y-1",
                isCreatingNewOnIn ? "md:col-span-4" : "md:col-span-6"
              )}
            >
              <label className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                用途 / 单号 / 备注（选填）
              </label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={
                  isOut
                    ? "如：2号机更换测针、量具保养领用..."
                    : "如：月度采购入库单 PO-202612..."
                }
                className="precision-field w-full h-8 rounded-lg border border-zinc-200/95 dark:border-white/[0.1] bg-zinc-50/50 dark:bg-white/[0.03] px-2.5 text-xs text-zinc-900 dark:text-white placeholder-zinc-400"
              />
            </div>

            <div className={cn(isCreatingNewOnIn ? "md:col-span-2" : "md:col-span-3")}>
              <motion.button
                type="submit"
                whileTap={TAP_SCALE}
                disabled={
                  !itemNameInput.trim() ||
                  parsedQty <= 0 ||
                  isInsufficientOut ||
                  isUnknownOnOut ||
                  (isOut && !recipient.trim())
                }
                className={cn(
                  "btn-sheen w-full h-8 inline-flex items-center justify-center gap-1.5 px-3 rounded-lg text-xs font-semibold shadow-tactile-primary transition-colors disabled:opacity-40 disabled:pointer-events-none",
                  isOut
                    ? "bg-rose-600 hover:bg-rose-500 text-white"
                    : "bg-emerald-600 hover:bg-emerald-500 text-white"
                )}
              >
                {isOut ? (
                  <ArrowUpFromLine className="h-3.5 w-3.5" />
                ) : (
                  <ArrowDownToLine className="h-3.5 w-3.5" />
                )}
                <span>{isOut ? "确认出库登记" : "确认入库登记"}</span>
              </motion.button>
            </div>
          </div>
        </form>
      </Collapsible>

      {/* Portal-rendered item suggestions popover (never clipped by overflow-hidden) */}
      {typeof document !== "undefined" &&
        dropdownOpen &&
        dropdownPos &&
        filteredSuggestions.length > 0 &&
        createPortal(
          <div
            ref={menuRef}
            style={{
              position: "fixed",
              top: dropdownPos.top,
              left: dropdownPos.left,
              width: dropdownPos.width,
            }}
            className="z-[180] max-h-60 overflow-y-auto rounded-xl border border-zinc-200/90 dark:border-white/[0.12] bg-white dark:bg-[#16161b] shadow-modal-light dark:shadow-popover p-1"
          >
            {filteredSuggestions.map((item, idx) => {
              const isSelected = matchedItem?.id === item.id;
              const isHighlighted = idx === highlightIdx;
              const outDisabled = isOut && item.currentStock <= 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setHighlightIdx(idx)}
                  onClick={() => handlePickSuggestion(item)}
                  className={cn(
                    "w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left transition-colors",
                    isSelected
                      ? "bg-sky-500/10 text-sky-800 dark:text-sky-200"
                      : isHighlighted
                        ? "bg-zinc-100/90 dark:bg-white/[0.08] text-zinc-950 dark:text-white"
                        : "text-zinc-800 dark:text-zinc-200",
                    outDisabled && "opacity-60"
                  )}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium truncate">
                      {item.name}
                    </div>
                    {(item.spec || item.location) && (
                      <div className="text-[10.5px] text-zinc-400 truncate">
                        {[item.spec, item.location].filter(Boolean).join(" · ")}
                      </div>
                    )}
                  </div>
                  <span
                    className={cn(
                      "shrink-0 px-2 py-0.5 rounded-md font-mono text-[10.5px] tabular-nums font-semibold",
                      item.status === "out_of_stock" || item.status === "negative"
                        ? "bg-rose-500/12 text-rose-600 dark:text-rose-400"
                        : item.status === "low"
                          ? "bg-amber-500/12 text-amber-700 dark:text-amber-300"
                          : "bg-zinc-100 dark:bg-white/[0.08] text-zinc-700 dark:text-zinc-300"
                    )}
                  >
                    存 {formatQty(item.currentStock)} {item.unit}
                  </span>
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </div>
  );
};
