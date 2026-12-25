import React, { useEffect, useState } from "react";
import { motion } from "motion/react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Clock,
  Edit3,
  Package,
  RefreshCw,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { SPRING_SNAPPY, TAP_SCALE } from "@/lib/motion";
import { ModalShell } from "@/components/ui/MotionPrimitives";
import { PrecisionSelect, type SelectOption } from "@/components/ui/FormControls";
import type {
  ComputedStockItem,
  ComputedStockTransaction,
  RegisterTransactionInput,
  StockTxType,
  UpdateTransactionInput,
  UpsertStockItemInput,
} from "../types";
import {
  formatLocalDateTime,
  formatQty,
  fromDateTimeLocalValue,
  roundQty,
  toDateTimeLocalValue,
} from "../core/engine";
import {
  COMMON_CATEGORIES,
  COMMON_DEPARTMENTS,
  COMMON_UNITS,
} from "../core/presets";

/* ============================================================================
 * 1. ItemEditorModal — Create or edit a catalog item
 * ========================================================================== */

interface ItemEditorModalProps {
  open: boolean;
  editingItem: ComputedStockItem | null;
  onClose: () => void;
  onSave: (input: UpsertStockItemInput) => boolean;
}

export const ItemEditorModal: React.FC<ItemEditorModalProps> = ({
  open,
  editingItem,
  onClose,
  onSave,
}) => {
  const [name, setName] = useState("");
  const [spec, setSpec] = useState("");
  const [unit, setUnit] = useState("件");
  const [category, setCategory] = useState("检测耗材");
  const [location, setLocation] = useState("");
  const [initialStockText, setInitialStockText] = useState("0");
  const [minStockText, setMinStockText] = useState("0");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!open) return;
    if (editingItem) {
      setName(editingItem.name);
      setSpec(editingItem.spec);
      setUnit(editingItem.unit || "件");
      setCategory(editingItem.category || "检测耗材");
      setLocation(editingItem.location);
      setInitialStockText(String(editingItem.initialStock));
      setMinStockText(String(editingItem.minStock));
      setNote(editingItem.note);
    } else {
      setName("");
      setSpec("");
      setUnit("件");
      setCategory("检测耗材");
      setLocation("");
      setInitialStockText("0");
      setMinStockText("0");
      setNote("");
    }
  }, [open, editingItem]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const ok = onSave({
      id: editingItem?.id,
      name: name.trim(),
      spec: spec.trim(),
      unit: unit.trim() || "件",
      category: category.trim() || "常规耗材",
      location: location.trim(),
      initialStock: roundQty(Number(initialStockText) || 0),
      minStock: roundQty(Number(minStockText) || 0),
      note: note.trim(),
    });
    if (ok) onClose();
  };

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      closeOnEsc
      panelClassName="w-full max-w-lg"
      ariaLabelledBy="stock-item-modal-title"
    >
      <form onSubmit={handleSubmit}>
        <div className="px-5 py-4 border-b border-zinc-200/80 dark:border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-xl bg-sky-500/10 border border-sky-500/20 text-sky-600 dark:text-sky-400 flex items-center justify-center">
              <Package className="h-4 w-4" />
            </div>
            <div>
              <h3
                id="stock-item-modal-title"
                className="text-sm font-semibold text-zinc-950 dark:text-white"
              >
                {editingItem ? "编辑物资档案" : "新增物资档案"}
              </h3>
              <p className="text-[11px] text-zinc-400">
                {editingItem
                  ? `当前结存 ${formatQty(editingItem.currentStock)} ${editingItem.unit}（期初 + 累计入库 - 累计出库）`
                  : "创建后即可在出入库记录表中快捷登记入库与领用"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.07]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 max-h-[70vh] overflow-y-auto">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1 sm:col-span-2">
              <label className="text-[11px] font-medium text-zinc-500">
                物资名称 <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="如：数显卡尺纽扣电池、三坐标红宝石测针"
                className="precision-field w-full h-9 rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/50 dark:bg-white/[0.03] px-3 text-xs text-zinc-900 dark:text-white"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-medium text-zinc-500">
                规格型号
              </label>
              <input
                type="text"
                value={spec}
                onChange={(e) => setSpec(e.target.value)}
                placeholder="如：SR44 / M2×20"
                className="precision-field w-full h-9 rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/50 dark:bg-white/[0.03] px-3 text-xs text-zinc-900 dark:text-white"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-medium text-zinc-500">
                物资分类
              </label>
              <input
                type="text"
                list="stock-modal-categories"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                placeholder="如：量具配件 / 检测耗材"
                className="precision-field w-full h-9 rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/50 dark:bg-white/[0.03] px-3 text-xs text-zinc-900 dark:text-white"
              />
              <datalist id="stock-modal-categories">
                {COMMON_CATEGORIES.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </div>

            <div className="space-y-1 sm:col-span-2">
              <label className="text-[11px] font-medium text-zinc-500">
                计量单位
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  type="text"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  className="precision-field w-20 h-8 rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/50 dark:bg-white/[0.03] px-2.5 text-xs font-medium text-zinc-900 dark:text-white"
                />
                {COMMON_UNITS.slice(0, 8).map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => setUnit(u)}
                    className={cn(
                      "px-2 py-1 rounded-md text-[11px] border transition-colors",
                      unit === u
                        ? "bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 border-zinc-900 dark:border-white font-semibold"
                        : "bg-zinc-50 dark:bg-white/[0.04] border-zinc-200 dark:border-white/[0.08] text-zinc-600 dark:text-zinc-300"
                    )}
                  >
                    {u}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-medium text-zinc-500">
                期初库存（建档初始数量）
              </label>
              <input
                type="number"
                min="0"
                step="any"
                value={initialStockText}
                onChange={(e) => setInitialStockText(e.target.value)}
                className="precision-field w-full h-9 rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/50 dark:bg-white/[0.03] px-3 font-mono text-xs text-zinc-900 dark:text-white"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-medium text-zinc-500">
                安全库存预警线（0 表示不预警）
              </label>
              <input
                type="number"
                min="0"
                step="any"
                value={minStockText}
                onChange={(e) => setMinStockText(e.target.value)}
                className="precision-field w-full h-9 rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/50 dark:bg-white/[0.03] px-3 font-mono text-xs text-zinc-900 dark:text-white"
              />
            </div>

            <div className="space-y-1 sm:col-span-2">
              <label className="text-[11px] font-medium text-zinc-500">
                存放位置 / 库位
              </label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="如：计量室 A-01 抽屉、CMM 恒温室 B-02"
                className="precision-field w-full h-9 rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/50 dark:bg-white/[0.03] px-3 text-xs text-zinc-900 dark:text-white"
              />
            </div>

            <div className="space-y-1 sm:col-span-2">
              <label className="text-[11px] font-medium text-zinc-500">
                备注说明
              </label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="选填，如适用机台、采购周期等"
                className="precision-field w-full h-9 rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/50 dark:bg-white/[0.03] px-3 text-xs text-zinc-900 dark:text-white"
              />
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-white/[0.02] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.04] text-xs font-medium text-zinc-700 dark:text-zinc-200"
          >
            取消
          </button>
          <motion.button
            type="submit"
            whileTap={TAP_SCALE}
            transition={SPRING_SNAPPY}
            className="px-4 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-white dark:hover:bg-zinc-200 text-white dark:text-zinc-950 text-xs font-semibold shadow-tactile-primary"
          >
            {editingItem ? "保存修改" : "确认新建"}
          </motion.button>
        </div>
      </form>
    </ModalShell>
  );
};

/* ============================================================================
 * 2. QuickActionModal — Direct Stock-In / Stock-Out for a chosen item
 * ========================================================================== */

interface QuickActionModalProps {
  item: ComputedStockItem | null;
  type: StockTxType;
  recentRecipients: readonly string[];
  onClose: () => void;
  onSubmit: (input: RegisterTransactionInput) => boolean;
}

export const QuickActionModal: React.FC<QuickActionModalProps> = ({
  item,
  type,
  recentRecipients,
  onClose,
  onSubmit,
}) => {
  const [quantityText, setQuantityText] = useState("1");
  const [recipient, setRecipient] = useState("");
  const [department, setDepartment] = useState("");
  const [occurredAtLocal, setOccurredAtLocal] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!item) return;
    setQuantityText("1");
    setRecipient("");
    setDepartment("");
    setOccurredAtLocal(toDateTimeLocalValue(formatLocalDateTime()));
    setNote("");
  }, [item, type]);

  const isOut = type === "out";
  const qty = roundQty(Number(quantityText));
  const validQty = Number.isFinite(qty) && qty > 0 ? qty : 0;
  const after = item
    ? isOut
      ? roundQty(item.currentStock - validQty)
      : roundQty(item.currentStock + validQty)
    : 0;
  const insufficient = Boolean(item && isOut && validQty > item.currentStock);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!item) return;
    const ok = onSubmit({
      itemId: item.id,
      itemName: item.name,
      type,
      quantity: validQty,
      recipient: recipient.trim(),
      department: department.trim(),
      occurredAt: fromDateTimeLocalValue(occurredAtLocal),
      note: note.trim(),
    });
    if (ok) onClose();
  };

  return (
    <ModalShell
      open={Boolean(item)}
      onClose={onClose}
      closeOnEsc
      panelClassName="w-full max-w-md"
      ariaLabelledBy="stock-quick-action-title"
    >
      {item && (
        <form onSubmit={handleSubmit}>
          <div className="px-5 py-4 border-b border-zinc-200/80 dark:border-white/[0.08] flex items-center justify-between">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={cn(
                  "h-8 w-8 rounded-xl border flex items-center justify-center shrink-0",
                  isOut
                    ? "bg-rose-500/10 border-rose-500/20 text-rose-600 dark:text-rose-400"
                    : "bg-emerald-500/10 border-emerald-500/20 text-emerald-600 dark:text-emerald-400"
                )}
              >
                {isOut ? (
                  <ArrowUpFromLine className="h-4 w-4" />
                ) : (
                  <ArrowDownToLine className="h-4 w-4" />
                )}
              </div>
              <div className="min-w-0">
                <h3
                  id="stock-quick-action-title"
                  className="text-sm font-semibold text-zinc-950 dark:text-white truncate"
                >
                  {isOut ? "快捷出库领用" : "快捷入库补仓"} · {item.name}
                </h3>
                <p className="text-[11px] font-mono tabular-nums text-zinc-500">
                  当前库存 {formatQty(item.currentStock)} {item.unit}
                  {validQty > 0 && ` → 变动后 ${formatQty(after)} ${item.unit}`}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.07]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="p-5 space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-zinc-500">
                  {isOut ? "出库数量" : "入库数量"} ({item.unit}){" "}
                  <span className="text-rose-500">*</span>
                </label>
                <input
                  type="number"
                  min="0.0001"
                  step="any"
                  required
                  autoFocus
                  value={quantityText}
                  onChange={(e) => setQuantityText(e.target.value)}
                  className={cn(
                    "precision-field w-full h-9 rounded-lg border bg-zinc-50/50 dark:bg-white/[0.03] px-3 font-mono text-xs font-semibold",
                    insufficient
                      ? "border-rose-400 text-rose-600"
                      : "border-zinc-200 dark:border-white/[0.1] text-zinc-900 dark:text-white"
                  )}
                />
                {insufficient && (
                  <p className="text-[10.5px] text-rose-600 dark:text-rose-400">
                    超出当前可用库存 ({formatQty(item.currentStock)} {item.unit})
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-zinc-500 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3 w-3" />
                    <span>{isOut ? "领用时间" : "入库时间"}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setOccurredAtLocal(toDateTimeLocalValue(formatLocalDateTime()))
                    }
                    className="inline-flex items-center gap-0.5 text-[10.5px] text-sky-600 dark:text-sky-400 hover:underline"
                  >
                    <RefreshCw className="h-2.5 w-2.5" />
                    <span>此刻</span>
                  </button>
                </label>
                <input
                  type="datetime-local"
                  value={occurredAtLocal}
                  onChange={(e) => setOccurredAtLocal(e.target.value)}
                  className="precision-field w-full h-9 rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/50 dark:bg-white/[0.03] px-2 font-mono text-[11px] text-zinc-900 dark:text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-zinc-500">
                  {isOut ? "领用人" : "经办人"}
                  {isOut && <span className="text-rose-500 ml-0.5">*</span>}
                </label>
                <input
                  type="text"
                  required={isOut}
                  value={recipient}
                  onChange={(e) => setRecipient(e.target.value)}
                  placeholder={isOut ? "填写领用人姓名" : "选填"}
                  className="precision-field w-full h-9 rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/50 dark:bg-white/[0.03] px-3 text-xs text-zinc-900 dark:text-white"
                />
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-zinc-500">
                  部门 / 产线
                </label>
                <input
                  type="text"
                  list="stock-quick-depts"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  placeholder="选填"
                  className="precision-field w-full h-9 rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/50 dark:bg-white/[0.03] px-3 text-xs text-zinc-900 dark:text-white"
                />
                <datalist id="stock-quick-depts">
                  {COMMON_DEPARTMENTS.map((d) => (
                    <option key={d} value={d} />
                  ))}
                </datalist>
              </div>
            </div>

            {recentRecipients.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[10.5px] text-zinc-400">常用：</span>
                {recentRecipients.slice(0, 6).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setRecipient(p)}
                    className={cn(
                      "px-2 py-0.5 rounded-full text-[11px] border transition-colors",
                      recipient === p
                        ? "bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 border-zinc-900 dark:border-white"
                        : "bg-zinc-50 dark:bg-white/[0.04] border-zinc-200 dark:border-white/[0.08] text-zinc-600 dark:text-zinc-300"
                    )}
                  >
                    {p}
                  </button>
                ))}
              </div>
            )}

            <div className="space-y-1">
              <label className="text-[11px] font-medium text-zinc-500">
                用途 / 单号 / 备注
              </label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="选填"
                className="precision-field w-full h-9 rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/50 dark:bg-white/[0.03] px-3 text-xs text-zinc-900 dark:text-white"
              />
            </div>
          </div>

          <div className="px-5 py-3.5 border-t border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-white/[0.02] flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.04] text-xs font-medium text-zinc-700 dark:text-zinc-200"
            >
              取消
            </button>
            <motion.button
              type="submit"
              disabled={validQty <= 0 || insufficient || (isOut && !recipient.trim())}
              whileTap={TAP_SCALE}
              transition={SPRING_SNAPPY}
              className={cn(
                "px-4 py-1.5 rounded-xl text-xs font-semibold text-white shadow-tactile-primary disabled:opacity-40",
                isOut
                  ? "bg-rose-600 hover:bg-rose-500"
                  : "bg-emerald-600 hover:bg-emerald-500"
              )}
            >
              {isOut ? "确认出库" : "确认入库"}
            </motion.button>
          </div>
        </form>
      )}
    </ModalShell>
  );
};

/* ============================================================================
 * 3. TransactionEditModal — Modify an existing in/out ledger entry
 * ========================================================================== */

interface TransactionEditModalProps {
  tx: ComputedStockTransaction | null;
  items: readonly ComputedStockItem[];
  onClose: () => void;
  onSave: (txId: string, patch: UpdateTransactionInput) => boolean;
}

export const TransactionEditModal: React.FC<TransactionEditModalProps> = ({
  tx,
  items,
  onClose,
  onSave,
}) => {
  const [itemId, setItemId] = useState("");
  const [type, setType] = useState<StockTxType>("out");
  const [quantityText, setQuantityText] = useState("1");
  const [recipient, setRecipient] = useState("");
  const [department, setDepartment] = useState("");
  const [occurredAtLocal, setOccurredAtLocal] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!tx) return;
    setItemId(tx.itemId);
    setType(tx.type);
    setQuantityText(String(tx.quantity));
    setRecipient(tx.recipient);
    setDepartment(tx.department);
    setOccurredAtLocal(toDateTimeLocalValue(tx.occurredAt));
    setNote(tx.note);
  }, [tx]);

  const itemOptions: SelectOption<string>[] = items.map((it) => ({
    value: it.id,
    label: it.name,
    hint: `存 ${formatQty(it.currentStock)} ${it.unit}`,
  }));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tx) return;
    const ok = onSave(tx.id, {
      itemId,
      type,
      quantity: roundQty(Number(quantityText)),
      recipient: recipient.trim(),
      department: department.trim(),
      occurredAt: fromDateTimeLocalValue(occurredAtLocal),
      note: note.trim(),
    });
    if (ok) onClose();
  };

  return (
    <ModalShell
      open={Boolean(tx)}
      onClose={onClose}
      closeOnEsc
      panelClassName="w-full max-w-md"
      ariaLabelledBy="stock-tx-edit-title"
    >
      {tx && (
        <form onSubmit={handleSubmit}>
          <div className="px-5 py-4 border-b border-zinc-200/80 dark:border-white/[0.08] flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="h-8 w-8 rounded-xl bg-zinc-100 dark:bg-white/[0.08] border border-zinc-200 dark:border-white/[0.1] text-zinc-700 dark:text-zinc-200 flex items-center justify-center">
                <Edit3 className="h-4 w-4" />
              </div>
              <div>
                <h3
                  id="stock-tx-edit-title"
                  className="text-sm font-semibold text-zinc-950 dark:text-white"
                >
                  编辑出入库记录
                </h3>
                <p className="text-[11px] text-zinc-400">
                  保存后系统将自动重算该物资全部历史结存与当前库存
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.07]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="p-5 space-y-3.5">
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-zinc-500">
                关联物资
              </label>
              <PrecisionSelect
                value={itemId}
                onChange={setItemId}
                options={itemOptions}
                className="w-full h-9"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-zinc-500">
                  出入库类型
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ["in", "入库 (+)"],
                      ["out", "出库 (-)"],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setType(val)}
                      className={cn(
                        "h-9 rounded-lg border text-xs font-semibold transition-colors",
                        type === val
                          ? val === "in"
                            ? "bg-emerald-600 text-white border-emerald-600"
                            : "bg-rose-600 text-white border-rose-600"
                          : "bg-zinc-50 dark:bg-white/[0.03] border-zinc-200 dark:border-white/[0.1] text-zinc-600 dark:text-zinc-300"
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-zinc-500">
                  数量 <span className="text-rose-500">*</span>
                </label>
                <input
                  type="number"
                  min="0.0001"
                  step="any"
                  required
                  value={quantityText}
                  onChange={(e) => setQuantityText(e.target.value)}
                  className="precision-field w-full h-9 rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/50 dark:bg-white/[0.03] px-3 font-mono text-xs font-semibold text-zinc-900 dark:text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-zinc-500">
                  {type === "out" ? "领用人" : "经办人"}
                  {type === "out" && <span className="text-rose-500 ml-0.5">*</span>}
                </label>
                <input
                  type="text"
                  required={type === "out"}
                  value={recipient}
                  onChange={(e) => setRecipient(e.target.value)}
                  className="precision-field w-full h-9 rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/50 dark:bg-white/[0.03] px-3 text-xs text-zinc-900 dark:text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-zinc-500">
                  部门 / 产线
                </label>
                <input
                  type="text"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  className="precision-field w-full h-9 rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/50 dark:bg-white/[0.03] px-3 text-xs text-zinc-900 dark:text-white"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-medium text-zinc-500">
                领用 / 登记时间
              </label>
              <input
                type="datetime-local"
                value={occurredAtLocal}
                onChange={(e) => setOccurredAtLocal(e.target.value)}
                className="precision-field w-full h-9 rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/50 dark:bg-white/[0.03] px-3 font-mono text-xs text-zinc-900 dark:text-white"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-medium text-zinc-500">备注</label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className="precision-field w-full h-9 rounded-lg border border-zinc-200 dark:border-white/[0.1] bg-zinc-50/50 dark:bg-white/[0.03] px-3 text-xs text-zinc-900 dark:text-white"
              />
            </div>
          </div>

          <div className="px-5 py-3.5 border-t border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/70 dark:bg-white/[0.02] flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-white dark:bg-white/[0.04] text-xs font-medium text-zinc-700 dark:text-zinc-200"
            >
              取消
            </button>
            <motion.button
              type="submit"
              whileTap={TAP_SCALE}
              transition={SPRING_SNAPPY}
              className="px-4 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-white dark:hover:bg-zinc-200 text-white dark:text-zinc-950 text-xs font-semibold shadow-tactile-primary"
            >
              保存更改
            </motion.button>
          </div>
        </form>
      )}
    </ModalShell>
  );
};
