import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import {
  FileCheck2,
  FileX2,
  Image as ImageIcon,
  ListFilter,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { GlassTabs } from "@/components/liquid-glass";
import { DateRangeCalendar } from "@/components/ui/DateRangeCalendar";
import { useI18n } from "@/lib/i18n";
import { EASE_PRECISION, POPOVER_MOTION, SPRING_SNAPPY } from "@/lib/motion";
import type { InstrumentStatusInfo } from "@/lib/status";
import {
  EMPTY_FILTER_VALUE,
  compareSerialStrings,
  getEffectiveCycleKey,
  getEffectiveNextCalDate,
  getNormalizedDeptKey,
  getNormalizedLocationKey,
  getNormalizedNameKey,
  getNormalizedSerialKey,
  getNormalizedSpecKey,
  hasMeaningfulValue,
  isColumnFilterActive,
  matchesDateRange,
  matchesInstrumentFilters,
  normalizeYmd,
  type CombinedInstrumentFilters,
  type TableFilterColumnKey,
} from "@/lib/tableFilters";
import { getThresholdVisuals } from "@/lib/thresholdColors";
import { cn, getTitlebarSafeTop } from "@/lib/utils";
import type {
  CalibrationStatus,
  ExpiryFilter,
  Instrument,
  NextCalPresenceFilter,
  PhotoFilter,
  ReportFilter,
  StatusFilter,
  TableColumnFilters,
  WarningThreshold,
} from "@/types";

export interface TableHeaderFilterContext {
  categoryScoped: Instrument[];
  statusById: Map<number, InstrumentStatusInfo>;
  searchIndexById: Map<number, string>;
  departmentOptions: string[];
  descThresholds: WarningThreshold[];
  statusFilter: StatusFilter;
  expiryFilter: ExpiryFilter;
  calTypeFilter: string;
  searchQuery: string;
  columnFilters: TableColumnFilters;
  onSelectStatusFilter: (next: StatusFilter) => void;
  onToggleStatusMulti: (status: CalibrationStatus) => void;
  onSelectExpiryFilter: (next: ExpiryFilter) => void;
  onCalTypeFilterChange: (next: string) => void;
  onUpdateColumnFilters: (patch: Partial<TableColumnFilters>) => void;
}

interface ColumnFilterPopoverProps {
  column: TableFilterColumnKey;
  label: string;
  align?: "left" | "right";
  width?: number;
  ctx: TableHeaderFilterContext;
  trailing?: React.ReactNode;
}

const MiniSearchInput: React.FC<{
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  autoFocus?: boolean;
}> = ({ value, onChange, placeholder, autoFocus = false }) => (
  <div className="relative flex items-center">
    <Search className="pointer-events-none absolute left-2.5 h-3 w-3 text-zinc-400 dark:text-zinc-500" />
    <input
      type="text"
      autoFocus={autoFocus}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className="h-7 w-full rounded-lg border border-zinc-200/90 bg-zinc-50/75 pl-7 pr-6 text-[11.5px] text-zinc-900 placeholder-zinc-400 transition-colors focus:border-zinc-400 focus:bg-white focus:outline-none dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-zinc-100 dark:placeholder-zinc-500 dark:focus:border-white/25 dark:focus:bg-white/[0.06]"
    />
    {value && (
      <button
        type="button"
        onClick={() => onChange("")}
        aria-label="Clear"
        className="absolute right-1.5 rounded-full p-0.5 text-zinc-400 transition-colors hover:bg-zinc-200/70 hover:text-zinc-700 dark:hover:bg-white/[0.1] dark:hover:text-zinc-200"
      >
        <X className="h-3 w-3" />
      </button>
    )}
  </div>
);

const OptionRow: React.FC<{
  selected: boolean;
  label: React.ReactNode;
  count?: number;
  leading?: React.ReactNode;
  mono?: boolean;
  onClick: () => void;
}> = ({ selected, label, count, leading, mono = false, onClick }) => (
  <button
    type="button"
    role="checkbox"
    aria-checked={selected}
    onClick={onClick}
    className={cn(
      "group/opt flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[11.5px] transition-colors",
      selected
        ? "bg-zinc-100/95 font-medium text-zinc-950 dark:bg-white/[0.09] dark:text-white"
        : "text-zinc-700 hover:bg-zinc-50 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-white/[0.05] dark:hover:text-white"
    )}
  >
    <span className="flex min-w-0 items-center gap-2">
      <span
        aria-hidden="true"
        className={cn(
          "relative flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-[4.5px] border transition-all duration-150",
          selected
            ? "border-zinc-900 bg-zinc-900 shadow-[0_1px_2px_rgba(15,23,42,0.18)] dark:border-white dark:bg-white dark:shadow-none"
            : "border-zinc-300/95 bg-white shadow-[0_1px_1.5px_rgba(15,23,42,0.04)] group-hover/opt:border-zinc-400 dark:border-white/[0.2] dark:bg-white/[0.04] dark:shadow-none dark:group-hover/opt:border-white/35"
        )}
      >
        <svg viewBox="0 0 12 12" className="h-2.5 w-2.5" fill="none">
          <motion.path
            d="M2.5 6.2L4.9 8.6L9.5 3.6"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="text-white dark:text-zinc-950"
            initial={false}
            animate={{
              pathLength: selected ? 1 : 0,
              opacity: selected ? 1 : 0,
            }}
            transition={{ duration: 0.16, ease: EASE_PRECISION }}
          />
        </svg>
      </span>
      {leading}
      <span className={cn("truncate", mono && "font-mono text-[11px]")}>
        {label}
      </span>
    </span>
    {typeof count === "number" && (
      <span
        className={cn(
          "shrink-0 font-mono text-[10.5px] tabular-nums",
          selected
            ? "text-zinc-600 dark:text-zinc-300"
            : count > 0
              ? "text-zinc-400 dark:text-zinc-500"
              : "text-zinc-300 dark:text-zinc-600"
        )}
      >
        {count}
      </span>
    )}
  </button>
);

interface ChecklistOption {
  value: string;
  label: string;
  count: number;
  muted?: boolean;
}

const SearchableMultiChecklist: React.FC<{
  options: ChecklistOption[];
  selected: string[];
  onChange: (next: string[]) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  searchPlaceholder: string;
  alwaysShowSearch?: boolean;
  autoFocusSearch?: boolean;
  mono?: boolean;
  emptyText: string;
  maxListHeightClass?: string;
}> = ({
  options,
  selected,
  onChange,
  searchQuery,
  onSearchChange,
  searchPlaceholder,
  alwaysShowSearch = true,
  autoFocusSearch = false,
  mono = false,
  emptyText,
  maxListHeightClass = "max-h-52",
}) => {
  const { t } = useI18n();
  const q = searchQuery.trim().toLowerCase();
  const visible = useMemo(
    () =>
      q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options,
    [options, q]
  );

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const allVisibleSelected =
    visible.length > 0 && visible.every((o) => selectedSet.has(o.value));

  const toggleItem = (val: string) => {
    if (selectedSet.has(val)) {
      onChange(selected.filter((v) => v !== val));
    } else {
      onChange([...selected, val]);
    }
  };

  const selectAllVisible = () => {
    const merged = new Set(selected);
    visible.forEach((o) => merged.add(o.value));
    onChange(Array.from(merged));
  };

  return (
    <div className="space-y-2">
      {(alwaysShowSearch || options.length > 5) && (
        <MiniSearchInput
          autoFocus={autoFocusSearch}
          value={searchQuery}
          onChange={onSearchChange}
          placeholder={searchPlaceholder}
        />
      )}

      <div className="flex items-center justify-between gap-2 px-1 text-[10.5px]">
        <span className="text-zinc-400 dark:text-zinc-500">
          {q
            ? t(`匹配 ${visible.length} 项`, `${visible.length} matched`)
            : t(`共 ${options.length} 项（可多选）`, `${options.length} items (multi)`)}
        </span>
        <div className="flex items-center gap-1.5">
          {visible.length > 0 && !allVisibleSelected && (q || visible.length <= 20) && (
            <button
              type="button"
              onClick={selectAllVisible}
              className="rounded px-1 py-0.5 font-medium text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-white"
            >
              {q ? t("全选匹配", "Select all") : t("全选", "All")}
            </button>
          )}
          {selected.length > 0 && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="rounded px-1 py-0.5 font-medium text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-white/[0.08] dark:hover:text-white"
            >
              {t(`已选 ${selected.length} · 清空`, `${selected.length} · Clear`)}
            </button>
          )}
        </div>
      </div>

      <div
        className={cn(
          "space-y-0.5 overflow-y-auto overflow-x-hidden pr-0.5",
          maxListHeightClass
        )}
      >
        {visible.map((opt) => (
          <OptionRow
            key={opt.value}
            selected={selectedSet.has(opt.value)}
            mono={mono && !opt.muted}
            label={
              opt.muted ? (
                <span className="text-zinc-400 dark:text-zinc-500">{opt.label}</span>
              ) : (
                opt.label
              )
            }
            count={opt.count}
            onClick={() => toggleItem(opt.value)}
          />
        ))}
        {visible.length === 0 && (
          <div className="py-5 text-center text-[11px] text-zinc-400 dark:text-zinc-500">
            {emptyText}
          </div>
        )}
      </div>
    </div>
  );
};

const TabDot: React.FC<{ active: boolean }> = ({ active }) =>
  active ? (
    <span
      aria-hidden="true"
      className="h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-900 dark:bg-white"
    />
  ) : null;

export const TableColumnFilter: React.FC<ColumnFilterPopoverProps> = ({
  column,
  label,
  align = "left",
  width = 264,
  ctx,
  trailing,
}) => {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [listSearch, setListSearch] = useState("");
  const [equipSection, setEquipSection] = useState<"names" | "depts">("names");
  const [serialSection, setSerialSection] = useState<"serials" | "specs">("serials");
  const [lastCalSection, setLastCalSection] = useState<"meta" | "date">("meta");
  const [nextCalSection, setNextCalSection] = useState<"window" | "date">("window");
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{
    top: number;
    left: number;
    maxHeight: number;
  } | null>(null);

  const combinedFilters = useMemo<CombinedInstrumentFilters>(
    () => ({
      statusFilter: ctx.statusFilter,
      expiryFilter: ctx.expiryFilter,
      calTypeFilter: ctx.calTypeFilter,
      searchQuery: ctx.searchQuery,
      columnFilters: ctx.columnFilters,
    }),
    [
      ctx.statusFilter,
      ctx.expiryFilter,
      ctx.calTypeFilter,
      ctx.searchQuery,
      ctx.columnFilters,
    ]
  );

  const active = isColumnFilterActive(column, combinedFilters);

  const handleToggleOpen = () => {
    setOpen((prev) => {
      const next = !prev;
      if (next) {
        setListSearch("");
        const cf = ctx.columnFilters;
        if (column === "equipment") {
          setEquipSection(
            cf.departments.length > 0 && cf.names.length === 0 ? "depts" : "names"
          );
        } else if (column === "serial") {
          setSerialSection(
            cf.modelSpecs.length > 0 && cf.serialNos.length === 0 ? "specs" : "serials"
          );
        } else if (column === "lastCal") {
          const hasDate = Boolean(cf.lastCalFrom || cf.lastCalTo);
          const hasMeta = ctx.calTypeFilter !== "all" || cf.cycles.length > 0;
          setLastCalSection(hasDate && !hasMeta ? "date" : "meta");
        } else if (column === "nextCal") {
          const hasDate = Boolean(cf.nextCalFrom || cf.nextCalTo);
          const hasWindow =
            ctx.expiryFilter !== "all" || cf.nextCalPresence !== "all";
          setNextCalSection(hasDate && !hasWindow ? "date" : "window");
        }
      }
      return next;
    });
  };

  const updatePos = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const titlebarSafeTop = getTitlebarSafeTop();
    const margin = 10;
    const popoverW = Math.min(width, window.innerWidth - margin * 2);
    const rawLeft = align === "right" ? rect.right - popoverW : rect.left;
    const left = Math.max(
      margin,
      Math.min(rawLeft, window.innerWidth - popoverW - margin)
    );
    const top = Math.max(titlebarSafeTop + 8, rect.bottom + 6);
    const maxHeight = Math.max(220, Math.min(480, window.innerHeight - top - 12));
    setPos({ top, left, maxHeight });
  }, [align, width]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePos();
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && menuRef.current?.contains(e.target)) {
        return;
      }
      updatePos();
    };
    const onResize = () => updatePos();
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open, updatePos]);

  useEffect(() => {
    if (!open) {
      setListSearch("");
      return;
    }
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  const facetPool = useMemo(() => {
    if (!open) return [];
    return ctx.categoryScoped.filter((inst) =>
      matchesInstrumentFilters(
        inst,
        ctx.statusById,
        ctx.searchIndexById,
        combinedFilters,
        { excludeColumn: column }
      )
    );
  }, [
    open,
    ctx.categoryScoped,
    ctx.statusById,
    ctx.searchIndexById,
    combinedFilters,
    column,
  ]);

  const resetThisColumn = useCallback(() => {
    switch (column) {
      case "equipment":
        ctx.onUpdateColumnFilters({ names: [], departments: [] });
        break;
      case "serial":
        ctx.onUpdateColumnFilters({ serialNos: [], modelSpecs: [] });
        break;
      case "location":
        ctx.onUpdateColumnFilters({ locations: [], photoFilter: "all" });
        break;
      case "lastCal":
        ctx.onCalTypeFilterChange("all");
        ctx.onUpdateColumnFilters({
          cycles: [],
          lastCalFrom: "",
          lastCalTo: "",
        });
        break;
      case "nextCal":
        ctx.onSelectExpiryFilter("all");
        ctx.onUpdateColumnFilters({
          nextCalPresence: "all",
          nextCalFrom: "",
          nextCalTo: "",
        });
        break;
      case "status":
        ctx.onSelectStatusFilter("all");
        break;
      case "report":
        ctx.onUpdateColumnFilters({ reportFilter: "all" });
        break;
    }
  }, [column, ctx]);

  const renderBody = () => {
    if (!open) return null;
    const cf = ctx.columnFilters;

    switch (column) {
      case "equipment": {
        // Equipment name options (cross-filtered by selected departments)
        const poolForNames =
          cf.departments.length > 0
            ? facetPool.filter((i) =>
                cf.departments.includes(getNormalizedDeptKey(i))
              )
            : facetPool;
        const nameSet = new Set<string>();
        for (const inst of ctx.categoryScoped) {
          const n = inst.name.trim();
          if (n) nameSet.add(n);
        }
        const nameCounts = new Map<string, number>();
        for (const inst of poolForNames) {
          const k = getNormalizedNameKey(inst);
          nameCounts.set(k, (nameCounts.get(k) || 0) + 1);
        }
        const nameOptions: ChecklistOption[] = Array.from(nameSet)
          .sort((a, b) => a.localeCompare(b, "zh-CN"))
          .map((n) => ({ value: n, label: n, count: nameCounts.get(n) ?? 0 }));

        // Department options (cross-filtered by selected equipment names)
        const poolForDepts =
          cf.names.length > 0
            ? facetPool.filter((i) => cf.names.includes(getNormalizedNameKey(i)))
            : facetPool;
        const deptCounts = new Map<string, number>();
        let hasEmptyDeptInCategory = false;
        for (const inst of ctx.categoryScoped) {
          if (!inst.department.trim()) hasEmptyDeptInCategory = true;
        }
        for (const inst of poolForDepts) {
          const k = getNormalizedDeptKey(inst);
          deptCounts.set(k, (deptCounts.get(k) || 0) + 1);
        }
        const deptOptions: ChecklistOption[] = ctx.departmentOptions.map((d) => ({
          value: d,
          label: d,
          count: deptCounts.get(d) ?? 0,
        }));
        if (hasEmptyDeptInCategory || cf.departments.includes(EMPTY_FILTER_VALUE)) {
          deptOptions.push({
            value: EMPTY_FILTER_VALUE,
            label: t("未填部门", "Unassigned"),
            count: deptCounts.get(EMPTY_FILTER_VALUE) ?? 0,
            muted: true,
          });
        }

        return (
          <div className="space-y-3">
            <GlassTabs<"names" | "depts">
              aria-label={t("设备与部门筛选分组", "Equipment and department filter tabs")}
              size="xs"
              fullWidth
              value={equipSection}
              onValueChange={(next) => {
                setEquipSection(next);
                setListSearch("");
              }}
              options={[
                {
                  value: "names",
                  label: (
                    <>
                      <span>{t("设备名称", "Equipment")}</span>
                      <TabDot active={cf.names.length > 0} />
                    </>
                  ),
                },
                {
                  value: "depts",
                  label: (
                    <>
                      <span>{t("使用部门", "Department")}</span>
                      <TabDot active={cf.departments.length > 0} />
                    </>
                  ),
                },
              ]}
            />

            {equipSection === "names" ? (
              <SearchableMultiChecklist
                options={nameOptions}
                selected={cf.names}
                onChange={(next) => ctx.onUpdateColumnFilters({ names: next })}
                searchQuery={listSearch}
                onSearchChange={setListSearch}
                searchPlaceholder={t("搜索设备名称...", "Search equipment names...")}
                alwaysShowSearch
                autoFocusSearch
                emptyText={t("无匹配设备名称", "No matching equipment")}
              />
            ) : (
              <SearchableMultiChecklist
                options={deptOptions}
                selected={cf.departments}
                onChange={(next) =>
                  ctx.onUpdateColumnFilters({ departments: next })
                }
                searchQuery={listSearch}
                onSearchChange={setListSearch}
                searchPlaceholder={t("搜索使用部门...", "Search departments...")}
                alwaysShowSearch={false}
                emptyText={t("无匹配部门", "No matching departments")}
              />
            )}
          </div>
        );
      }

      case "serial": {
        // Serial numbers (cross-filtered by selected specs)
        const poolForSerials =
          cf.modelSpecs.length > 0
            ? facetPool.filter((i) =>
                cf.modelSpecs.includes(getNormalizedSpecKey(i))
              )
            : facetPool;
        const serialSet = new Set<string>();
        let hasEmptySerialInCategory = false;
        for (const inst of ctx.categoryScoped) {
          if (hasMeaningfulValue(inst.serialNo)) serialSet.add(inst.serialNo.trim());
          else hasEmptySerialInCategory = true;
        }
        const serialCounts = new Map<string, number>();
        for (const inst of poolForSerials) {
          const k = getNormalizedSerialKey(inst);
          serialCounts.set(k, (serialCounts.get(k) || 0) + 1);
        }
        const serialOptions: ChecklistOption[] = Array.from(serialSet)
          .sort(compareSerialStrings)
          .map((s) => ({ value: s, label: s, count: serialCounts.get(s) ?? 0 }));
        if (
          hasEmptySerialInCategory ||
          cf.serialNos.includes(EMPTY_FILTER_VALUE)
        ) {
          serialOptions.push({
            value: EMPTY_FILTER_VALUE,
            label: t("未填编号", "Missing Serial"),
            count: serialCounts.get(EMPTY_FILTER_VALUE) ?? 0,
            muted: true,
          });
        }

        // Model / Spec options (cross-filtered by selected serials)
        const poolForSpecs =
          cf.serialNos.length > 0
            ? facetPool.filter((i) =>
                cf.serialNos.includes(getNormalizedSerialKey(i))
              )
            : facetPool;
        const specSet = new Set<string>();
        let hasEmptySpecInCategory = false;
        for (const inst of ctx.categoryScoped) {
          if (hasMeaningfulValue(inst.modelSpec)) specSet.add(inst.modelSpec.trim());
          else hasEmptySpecInCategory = true;
        }
        const specCounts = new Map<string, number>();
        for (const inst of poolForSpecs) {
          const k = getNormalizedSpecKey(inst);
          specCounts.set(k, (specCounts.get(k) || 0) + 1);
        }
        const specOptions: ChecklistOption[] = Array.from(specSet)
          .sort(compareSerialStrings)
          .map((s) => ({ value: s, label: s, count: specCounts.get(s) ?? 0 }));
        if (hasEmptySpecInCategory || cf.modelSpecs.includes(EMPTY_FILTER_VALUE)) {
          specOptions.push({
            value: EMPTY_FILTER_VALUE,
            label: t("未填型号规格", "Missing Model/Spec"),
            count: specCounts.get(EMPTY_FILTER_VALUE) ?? 0,
            muted: true,
          });
        }

        return (
          <div className="space-y-3">
            <GlassTabs<"serials" | "specs">
              aria-label={t("编号与型号筛选分组", "Serial and model filter tabs")}
              size="xs"
              fullWidth
              value={serialSection}
              onValueChange={(next) => {
                setSerialSection(next);
                setListSearch("");
              }}
              options={[
                {
                  value: "serials",
                  label: (
                    <>
                      <span>{t("编号", "Serial No.")}</span>
                      <TabDot active={cf.serialNos.length > 0} />
                    </>
                  ),
                },
                {
                  value: "specs",
                  label: (
                    <>
                      <span>{t("型号规格", "Model / Spec")}</span>
                      <TabDot active={cf.modelSpecs.length > 0} />
                    </>
                  ),
                },
              ]}
            />

            {serialSection === "serials" ? (
              <SearchableMultiChecklist
                options={serialOptions}
                selected={cf.serialNos}
                onChange={(next) =>
                  ctx.onUpdateColumnFilters({ serialNos: next })
                }
                searchQuery={listSearch}
                onSearchChange={setListSearch}
                searchPlaceholder={t("搜索编号...", "Search serial numbers...")}
                alwaysShowSearch
                autoFocusSearch
                mono
                emptyText={t("无匹配编号", "No matching serial numbers")}
              />
            ) : (
              <SearchableMultiChecklist
                options={specOptions}
                selected={cf.modelSpecs}
                onChange={(next) =>
                  ctx.onUpdateColumnFilters({ modelSpecs: next })
                }
                searchQuery={listSearch}
                onSearchChange={setListSearch}
                searchPlaceholder={t("搜索型号规格...", "Search models or specs...")}
                alwaysShowSearch
                autoFocusSearch
                emptyText={t("无匹配型号规格", "No matching models or specs")}
              />
            )}
          </div>
        );
      }

      case "location": {
        let hasPhotoCount = 0;
        let noPhotoCount = 0;
        const poolAfterLoc =
          cf.locations.length > 0
            ? facetPool.filter((i) =>
                cf.locations.includes(getNormalizedLocationKey(i))
              )
            : facetPool;
        for (const inst of poolAfterLoc) {
          if (inst.photoPath.trim()) hasPhotoCount++;
          else noPhotoCount++;
        }

        const poolAfterPhoto =
          cf.photoFilter === "has_photo"
            ? facetPool.filter((i) => i.photoPath.trim() !== "")
            : cf.photoFilter === "no_photo"
              ? facetPool.filter((i) => i.photoPath.trim() === "")
              : facetPool;

        const allLocSet = new Set<string>();
        let hasEmptyInCategory = false;
        for (const inst of ctx.categoryScoped) {
          const loc = inst.location.trim();
          if (loc) allLocSet.add(loc);
          else hasEmptyInCategory = true;
        }
        const locCounts = new Map<string, number>();
        for (const inst of poolAfterPhoto) {
          const k = getNormalizedLocationKey(inst);
          locCounts.set(k, (locCounts.get(k) || 0) + 1);
        }

        const locationOptions: ChecklistOption[] = Array.from(allLocSet)
          .sort((a, b) => a.localeCompare(b, "zh-CN"))
          .map((loc) => ({ value: loc, label: loc, count: locCounts.get(loc) ?? 0 }));
        if (hasEmptyInCategory || cf.locations.includes(EMPTY_FILTER_VALUE)) {
          locationOptions.push({
            value: EMPTY_FILTER_VALUE,
            label: t("未登记", "Unassigned"),
            count: locCounts.get(EMPTY_FILTER_VALUE) ?? 0,
            muted: true,
          });
        }

        return (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center gap-1 px-1 text-[10.5px] font-medium text-zinc-400 dark:text-zinc-500">
                <ImageIcon className="h-3 w-3" />
                <span>{t("位置照片", "Location Photo")}</span>
              </div>
              <GlassTabs<PhotoFilter>
                aria-label={t("位置照片筛选", "Location photo filter")}
                size="xs"
                fullWidth
                value={cf.photoFilter}
                onValueChange={(val) =>
                  ctx.onUpdateColumnFilters({ photoFilter: val })
                }
                options={[
                  { value: "all", label: t("全部", "All") },
                  {
                    value: "has_photo",
                    label: (
                      <>
                        <span>{t("有图", "Photo")}</span>
                        <span className="font-mono text-[10px] tabular-nums opacity-60">
                          {hasPhotoCount}
                        </span>
                      </>
                    ),
                  },
                  {
                    value: "no_photo",
                    label: (
                      <>
                        <span>{t("无图", "None")}</span>
                        <span className="font-mono text-[10px] tabular-nums opacity-60">
                          {noPhotoCount}
                        </span>
                      </>
                    ),
                  },
                ]}
              />
            </div>

            <SearchableMultiChecklist
              options={locationOptions}
              selected={cf.locations}
              onChange={(next) => ctx.onUpdateColumnFilters({ locations: next })}
              searchQuery={listSearch}
              onSearchChange={setListSearch}
              searchPlaceholder={t("搜索存放位置...", "Search locations...")}
              alwaysShowSearch={false}
              emptyText={t("无匹配位置", "No matching locations")}
              maxListHeightClass="max-h-48"
            />
          </div>
        );
      }

      case "lastCal": {
        const hasMetaActive =
          ctx.calTypeFilter !== "all" || cf.cycles.length > 0;
        const hasDateActive = Boolean(cf.lastCalFrom || cf.lastCalTo);

        const cycleSet = new Set<number>();
        let hasNoneCycle = false;
        for (const inst of ctx.categoryScoped) {
          const k = getEffectiveCycleKey(inst);
          if (k === "none") hasNoneCycle = true;
          else cycleSet.add(Number(k));
        }
        const sortedCycles = Array.from(cycleSet).sort((a, b) => a - b);

        const poolForCycle = facetPool.filter((inst) => {
          if (ctx.calTypeFilter !== "all" && inst.calibrationType !== ctx.calTypeFilter) {
            return false;
          }
          if (
            (cf.lastCalFrom || cf.lastCalTo) &&
            !matchesDateRange(normalizeYmd(inst.lastCalDate), cf.lastCalFrom, cf.lastCalTo)
          ) {
            return false;
          }
          return true;
        });
        const cycleCounts = new Map<string, number>();
        for (const inst of poolForCycle) {
          const k = getEffectiveCycleKey(inst);
          cycleCounts.set(k, (cycleCounts.get(k) || 0) + 1);
        }

        const toggleCycle = (key: string) => {
          const next = cf.cycles.includes(key)
            ? cf.cycles.filter((v) => v !== key)
            : [...cf.cycles, key];
          ctx.onUpdateColumnFilters({ cycles: next });
        };

        return (
          <div className="space-y-3">
            <GlassTabs<"meta" | "date">
              aria-label={t("上次校验筛选分组", "Last calibration filter sections")}
              size="xs"
              fullWidth
              value={lastCalSection}
              onValueChange={setLastCalSection}
              options={[
                {
                  value: "meta",
                  label: (
                    <>
                      <span>{t("方式与周期", "Method & Cycle")}</span>
                      <TabDot active={hasMetaActive} />
                    </>
                  ),
                },
                {
                  value: "date",
                  label: (
                    <>
                      <span>{t("校验日期", "Cal Date")}</span>
                      <TabDot active={hasDateActive} />
                    </>
                  ),
                },
              ]}
            />

            {lastCalSection === "meta" ? (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <div className="px-1 text-[10.5px] font-medium text-zinc-400 dark:text-zinc-500">
                    {t("校验方式", "Calibration Method")}
                  </div>
                  <GlassTabs<string>
                    aria-label={t("校验方式筛选", "Calibration method filter")}
                    size="xs"
                    fullWidth
                    value={ctx.calTypeFilter}
                    onValueChange={ctx.onCalTypeFilterChange}
                    options={[
                      { value: "all", label: t("全部", "All") },
                      { value: "external", label: t("外校", "Ext") },
                      { value: "internal", label: t("内校", "Int") },
                      { value: "exempt", label: t("免校", "Exm") },
                    ]}
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[10.5px] font-medium text-zinc-400 dark:text-zinc-500">
                      {t("校验周期（可多选）", "Calibration Cycle (Multi)")}
                    </span>
                    {cf.cycles.length > 0 && (
                      <button
                        type="button"
                        onClick={() => ctx.onUpdateColumnFilters({ cycles: [] })}
                        className="rounded px-1 py-0.5 text-[10.5px] font-medium text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-white"
                      >
                        {t(`已选 ${cf.cycles.length} · 清空`, `${cf.cycles.length} · Clear`)}
                      </button>
                    )}
                  </div>
                  <div className="max-h-48 space-y-0.5 overflow-y-auto overflow-x-hidden pr-0.5">
                    {sortedCycles.map((months) => {
                      const key = String(months);
                      return (
                        <OptionRow
                          key={key}
                          selected={cf.cycles.includes(key)}
                          label={t(`${months} 个月`, `${months} months`)}
                          count={cycleCounts.get(key) ?? 0}
                          onClick={() => toggleCycle(key)}
                        />
                      );
                    })}
                    {(hasNoneCycle || cf.cycles.includes("none")) && (
                      <OptionRow
                        selected={cf.cycles.includes("none")}
                        label={
                          <span className="text-zinc-400 dark:text-zinc-500">
                            {t("无周期 / 免校", "None / Exempt")}
                          </span>
                        }
                        count={cycleCounts.get("none") ?? 0}
                        onClick={() => toggleCycle("none")}
                      />
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <DateRangeCalendar
                from={cf.lastCalFrom}
                to={cf.lastCalTo}
                onChange={(from, to) =>
                  ctx.onUpdateColumnFilters({ lastCalFrom: from, lastCalTo: to })
                }
              />
            )}
          </div>
        );
      }

      case "nextCal": {
        const hasWindowActive =
          ctx.expiryFilter !== "all" || cf.nextCalPresence !== "all";
        const hasDateActive = Boolean(cf.nextCalFrom || cf.nextCalTo);

        let expiredCount = 0;
        let hasDateCount = 0;
        let noDateCount = 0;
        const byDays: Record<number, number> = {};
        for (const tier of ctx.descThresholds) byDays[tier.days] = 0;

        for (const inst of facetPool) {
          const nextDate = getEffectiveNextCalDate(inst);
          if (nextDate) hasDateCount++;
          else noDateCount++;

          const st = ctx.statusById.get(inst.id);
          if (!st || st.daysRemaining === null) continue;
          if (st.daysRemaining < 0) {
            expiredCount++;
          } else {
            for (const tier of ctx.descThresholds) {
              if (st.daysRemaining <= tier.days) byDays[tier.days] += 1;
            }
          }
        }

        const togglePresence = (next: NextCalPresenceFilter) => {
          const target = cf.nextCalPresence === next ? "all" : next;
          if (target === "no_date") {
            ctx.onSelectExpiryFilter("all");
            ctx.onUpdateColumnFilters({
              nextCalPresence: target,
              nextCalFrom: "",
              nextCalTo: "",
            });
          } else {
            ctx.onUpdateColumnFilters({ nextCalPresence: target });
          }
        };

        return (
          <div className="space-y-3">
            <GlassTabs<"window" | "date">
              aria-label={t("下次校验筛选分组", "Next calibration filter sections")}
              size="xs"
              fullWidth
              value={nextCalSection}
              onValueChange={setNextCalSection}
              options={[
                {
                  value: "window",
                  label: (
                    <>
                      <span>{t("到期窗口", "Due Window")}</span>
                      <TabDot active={hasWindowActive} />
                    </>
                  ),
                },
                {
                  value: "date",
                  label: (
                    <>
                      <span>{t("日期选择", "Calendar")}</span>
                      <TabDot active={hasDateActive} />
                    </>
                  ),
                },
              ]}
            />

            {nextCalSection === "window" ? (
              <div className="space-y-2.5">
                <div className="space-y-0.5">
                  <div className="mb-1 px-1 text-[10.5px] font-medium text-zinc-400 dark:text-zinc-500">
                    {t("预警期限", "Expiry Threshold")}
                  </div>
                  <OptionRow
                    selected={
                      ctx.expiryFilter === "all" &&
                      cf.nextCalPresence === "all" &&
                      !cf.nextCalFrom &&
                      !cf.nextCalTo
                    }
                    label={t("全部", "All")}
                    count={facetPool.length}
                    onClick={() => {
                      ctx.onSelectExpiryFilter("all");
                      ctx.onUpdateColumnFilters({
                        nextCalPresence: "all",
                        nextCalFrom: "",
                        nextCalTo: "",
                      });
                    }}
                  />
                  {ctx.descThresholds.map((tier) => {
                    const visuals = getThresholdVisuals(tier.color);
                    const selected = ctx.expiryFilter === tier.days;
                    return (
                      <OptionRow
                        key={tier.id}
                        selected={selected}
                        label={t(`${tier.days}天内到期`, `Due within ${tier.days}d`)}
                        count={byDays[tier.days] ?? 0}
                        leading={
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{ backgroundColor: visuals.hex }}
                          />
                        }
                        onClick={() => {
                          ctx.onUpdateColumnFilters({
                            nextCalPresence: "all",
                            nextCalFrom: "",
                            nextCalTo: "",
                          });
                          ctx.onSelectExpiryFilter(selected ? "all" : tier.days);
                        }}
                      />
                    );
                  })}
                  <OptionRow
                    selected={ctx.expiryFilter === "expired"}
                    label={t("已超期", "Expired")}
                    count={expiredCount}
                    leading={
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500" />
                    }
                    onClick={() => {
                      ctx.onUpdateColumnFilters({
                        nextCalPresence: "all",
                        nextCalFrom: "",
                        nextCalTo: "",
                      });
                      ctx.onSelectExpiryFilter(
                        ctx.expiryFilter === "expired" ? "all" : "expired"
                      );
                    }}
                  />
                </div>

                <div className="space-y-0.5 border-t border-zinc-100 pt-2 dark:border-white/[0.07]">
                  <div className="mb-1 px-1 text-[10.5px] font-medium text-zinc-400 dark:text-zinc-500">
                    {t("日期状态", "Date Presence")}
                  </div>
                  <OptionRow
                    selected={cf.nextCalPresence === "has_date"}
                    label={t("已设下次校验日期", "Has Next Cal Date")}
                    count={hasDateCount}
                    onClick={() => togglePresence("has_date")}
                  />
                  <OptionRow
                    selected={cf.nextCalPresence === "no_date"}
                    label={t("未设日期 / 免校", "No Date / Exempt")}
                    count={noDateCount}
                    onClick={() => togglePresence("no_date")}
                  />
                </div>
              </div>
            ) : (
              <DateRangeCalendar
                from={cf.nextCalFrom}
                to={cf.nextCalTo}
                onChange={(from, to) => {
                  if (from || to) {
                    ctx.onSelectExpiryFilter("all");
                  }
                  ctx.onUpdateColumnFilters({
                    nextCalPresence: "all",
                    nextCalFrom: from,
                    nextCalTo: to,
                  });
                }}
              />
            )}
          </div>
        );
      }

      case "status": {
        const counts: Record<StatusFilter, number> = {
          all: facetPool.length,
          valid: 0,
          warning: 0,
          expired: 0,
          exempt: 0,
        };
        for (const inst of facetPool) {
          const st = ctx.statusById.get(inst.id)?.status ?? "exempt";
          counts[st] += 1;
        }
        const activeStatuses: CalibrationStatus[] =
          cf.statuses.length > 0
            ? cf.statuses
            : ctx.statusFilter !== "all"
              ? [ctx.statusFilter]
              : [];
        const items: Array<{
          value: CalibrationStatus;
          label: string;
          dot: string;
        }> = [
          { value: "valid", label: t("正常有效", "Valid"), dot: "bg-emerald-500" },
          { value: "warning", label: t("即将到期", "Due Soon"), dot: "bg-amber-500" },
          { value: "expired", label: t("已超期", "Expired"), dot: "bg-rose-500" },
          { value: "exempt", label: t("免校归档", "Exempt"), dot: "bg-zinc-400" },
        ];
        return (
          <div className="space-y-1">
            <div className="flex items-center justify-between px-1 text-[10.5px]">
              <span className="text-zinc-400 dark:text-zinc-500">
                {t("效期状态（可多选）", "Status (Multi)")}
              </span>
              {activeStatuses.length > 0 && (
                <button
                  type="button"
                  onClick={() => ctx.onSelectStatusFilter("all")}
                  className="rounded px-1 py-0.5 font-medium text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-white"
                >
                  {t("清空", "Clear")}
                </button>
              )}
            </div>
            <div className="space-y-0.5">
              {items.map((item) => (
                <OptionRow
                  key={item.value}
                  selected={activeStatuses.includes(item.value)}
                  label={item.label}
                  count={counts[item.value]}
                  leading={
                    <span
                      className={cn("h-1.5 w-1.5 shrink-0 rounded-full", item.dot)}
                    />
                  }
                  onClick={() => ctx.onToggleStatusMulti(item.value)}
                />
              ))}
            </div>
          </div>
        );
      }

      case "report": {
        let hasReport = 0;
        let noReport = 0;
        for (const inst of facetPool) {
          if (inst.reportCount > 0) hasReport++;
          else noReport++;
        }
        const options: Array<{
          value: ReportFilter;
          label: string;
          count: number;
          icon?: React.ReactNode;
        }> = [
          {
            value: "all",
            label: t("全部", "All"),
            count: facetPool.length,
          },
          {
            value: "has",
            label: t("有校验报告", "Has Report"),
            count: hasReport,
            icon: (
              <FileCheck2 className="h-3.5 w-3.5 shrink-0 text-zinc-700 dark:text-zinc-200" />
            ),
          },
          {
            value: "none",
            label: t("无校验报告", "No Report"),
            count: noReport,
            icon: (
              <FileX2 className="h-3.5 w-3.5 shrink-0 text-zinc-400 dark:text-zinc-500" />
            ),
          },
        ];

        return (
          <div className="space-y-0.5">
            {options.map((opt) => (
              <OptionRow
                key={opt.value}
                selected={cf.reportFilter === opt.value}
                label={opt.label}
                count={opt.count}
                leading={opt.icon}
                onClick={() => {
                  ctx.onUpdateColumnFilters({
                    reportFilter:
                      cf.reportFilter === opt.value && opt.value !== "all"
                        ? "all"
                        : opt.value,
                  });
                }}
              />
            ))}
          </div>
        );
      }
    }
  };

  return (
    <div className="flex items-center gap-1">
      <motion.button
        ref={triggerRef}
        type="button"
        whileTap={{ scale: 0.97 }}
        transition={SPRING_SNAPPY}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t(`筛选 ${label}`, `Filter ${label}`)}
        title={t(`筛选：${label}`, `Filter: ${label}`)}
        onClick={handleToggleOpen}
        className={cn(
          "group/th -ml-1.5 inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-[13px] font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/45",
          active
            ? "bg-zinc-900/[0.075] text-zinc-950 ring-1 ring-inset ring-zinc-900/[0.1] hover:bg-zinc-900/[0.11] dark:bg-white/[0.13] dark:text-white dark:ring-white/[0.15] dark:hover:bg-white/[0.18]"
            : open
              ? "bg-zinc-100 text-zinc-800 dark:bg-white/[0.09] dark:text-zinc-100"
              : "text-zinc-500 hover:bg-zinc-200/60 hover:text-zinc-800 dark:text-zinc-400 dark:hover:bg-white/[0.07] dark:hover:text-zinc-100"
        )}
      >
        <span>{label}</span>
        <ListFilter
          className={cn(
            "h-3.5 w-3.5 shrink-0 transition-colors",
            active
              ? "text-zinc-900 dark:text-white"
              : open
                ? "text-zinc-600 dark:text-zinc-200"
                : "text-zinc-400 group-hover/th:text-zinc-600 dark:text-zinc-500 dark:group-hover/th:text-zinc-300"
          )}
        />
      </motion.button>
      {trailing}

      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {open && pos && (
              <motion.div
                ref={menuRef}
                role="dialog"
                aria-label={t(`${label} 筛选`, `${label} Filter`)}
                {...POPOVER_MOTION}
                style={{
                  position: "fixed",
                  top: pos.top,
                  left: pos.left,
                  width: Math.min(width, window.innerWidth - 20),
                  maxHeight: pos.maxHeight,
                  transformOrigin: align === "right" ? "top right" : "top left",
                }}
                className="no-print z-[180] flex flex-col overflow-hidden rounded-xl border border-zinc-200/90 bg-white shadow-modal-light dark:border-white/[0.11] dark:bg-[#16161b] dark:shadow-popover"
              >
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-zinc-100 px-3.5 py-2 dark:border-white/[0.07]">
                  <span className="truncate text-[11.5px] font-semibold text-zinc-800 dark:text-zinc-100">
                    {label}
                  </span>
                  {active && (
                    <button
                      type="button"
                      onClick={resetThisColumn}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-zinc-200/85 bg-zinc-50/80 px-1.5 py-0.5 text-[10.5px] font-medium text-zinc-600 transition-colors hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-950 dark:border-white/[0.1] dark:bg-white/[0.05] dark:text-zinc-300 dark:hover:bg-white/[0.1] dark:hover:text-white"
                    >
                      <RotateCcw className="h-2.5 w-2.5" />
                      <span>{t("重置", "Reset")}</span>
                    </button>
                  )}
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto [overflow-x:clip] px-4 py-3">
                  {renderBody()}
                </div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
};
