import type { InstrumentStatusInfo } from "@/lib/status";
import type {
  ExpiryFilter,
  Instrument,
  SortMode,
  StatusFilter,
  TableColumnFilters,
} from "@/types";

export const EMPTY_FILTER_VALUE = "__empty__";
export const EMPTY_LOCATION_VALUE = EMPTY_FILTER_VALUE;

export const DEFAULT_TABLE_COLUMN_FILTERS: TableColumnFilters = {
  names: [],
  departments: [],
  serialNos: [],
  modelSpecs: [],
  locations: [],
  photoFilter: "all",
  cycles: [],
  lastCalFrom: "",
  lastCalTo: "",
  nextCalPresence: "all",
  nextCalFrom: "",
  nextCalTo: "",
  statuses: [],
  reportFilter: "all",
};

export type TableFilterColumnKey =
  | "equipment"
  | "serial"
  | "location"
  | "lastCal"
  | "nextCal"
  | "status"
  | "report";

export interface CombinedInstrumentFilters {
  statusFilter: StatusFilter;
  expiryFilter: ExpiryFilter;
  calTypeFilter: string;
  searchQuery: string;
  columnFilters: TableColumnFilters;
}

const serialCollator = new Intl.Collator("zh-CN", {
  numeric: true,
  sensitivity: "base",
});

export function hasMeaningfulValue(raw: string | null | undefined): boolean {
  const s = (raw ?? "").trim();
  return s !== "" && s !== "/" && s !== "-" && s !== "—";
}

export function normalizeYmd(dateStr: string | null | undefined): string {
  const s = (dateStr ?? "").trim();
  const match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  if (!match) return "";
  return `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
}

export function getEffectiveNextCalDate(
  inst: Pick<Instrument, "exemptCalibration" | "nextCalDate">
): string {
  if (inst.exemptCalibration) return "";
  return normalizeYmd(inst.nextCalDate);
}

export function getEffectiveCycleKey(
  inst: Pick<Instrument, "exemptCalibration" | "calCycleMonths">
): string {
  if (inst.exemptCalibration || !inst.calCycleMonths || inst.calCycleMonths <= 0) {
    return "none";
  }
  return String(inst.calCycleMonths);
}

export function getNormalizedNameKey(inst: Pick<Instrument, "name">): string {
  const v = inst.name.trim();
  return v ? v : EMPTY_FILTER_VALUE;
}

export function getNormalizedDeptKey(inst: Pick<Instrument, "department">): string {
  const v = inst.department.trim();
  return v ? v : EMPTY_FILTER_VALUE;
}

export function getNormalizedSerialKey(inst: Pick<Instrument, "serialNo">): string {
  return hasMeaningfulValue(inst.serialNo) ? inst.serialNo.trim() : EMPTY_FILTER_VALUE;
}

export function getNormalizedSpecKey(inst: Pick<Instrument, "modelSpec">): string {
  return hasMeaningfulValue(inst.modelSpec) ? inst.modelSpec.trim() : EMPTY_FILTER_VALUE;
}

export function getNormalizedLocationKey(inst: Pick<Instrument, "location">): string {
  const loc = inst.location.trim();
  return loc ? loc : EMPTY_FILTER_VALUE;
}

export function hasActiveTableColumnFilters(filters: TableColumnFilters): boolean {
  return (
    filters.names.length > 0 ||
    filters.departments.length > 0 ||
    filters.serialNos.length > 0 ||
    filters.modelSpecs.length > 0 ||
    filters.locations.length > 0 ||
    filters.photoFilter !== "all" ||
    filters.cycles.length > 0 ||
    filters.lastCalFrom !== "" ||
    filters.lastCalTo !== "" ||
    filters.nextCalPresence !== "all" ||
    filters.nextCalFrom !== "" ||
    filters.nextCalTo !== "" ||
    filters.statuses.length > 0 ||
    filters.reportFilter !== "all"
  );
}

export function isColumnFilterActive(
  col: TableFilterColumnKey,
  filters: Pick<
    CombinedInstrumentFilters,
    "statusFilter" | "expiryFilter" | "calTypeFilter" | "columnFilters"
  >
): boolean {
  const cf = filters.columnFilters;
  switch (col) {
    case "equipment":
      return cf.names.length > 0 || cf.departments.length > 0;
    case "serial":
      return cf.serialNos.length > 0 || cf.modelSpecs.length > 0;
    case "location":
      return cf.locations.length > 0 || cf.photoFilter !== "all";
    case "lastCal":
      return (
        filters.calTypeFilter !== "all" ||
        cf.cycles.length > 0 ||
        cf.lastCalFrom !== "" ||
        cf.lastCalTo !== ""
      );
    case "nextCal":
      return (
        filters.expiryFilter !== "all" ||
        cf.nextCalPresence !== "all" ||
        cf.nextCalFrom !== "" ||
        cf.nextCalTo !== ""
      );
    case "status":
      return filters.statusFilter !== "all" || cf.statuses.length > 0;
    case "report":
      return cf.reportFilter !== "all";
  }
}

export function matchesDateRange(
  dateStr: string,
  from: string,
  to: string
): boolean {
  const normFrom = normalizeYmd(from);
  const normTo = normalizeYmd(to);
  if (!normFrom && !normTo) return true;
  if (!dateStr) return false;
  if (normFrom && dateStr < normFrom) return false;
  if (normTo && dateStr > normTo) return false;
  return true;
}

export function matchesInstrumentFilters(
  inst: Instrument,
  statusById: Map<number, InstrumentStatusInfo>,
  searchIndexById: Map<number, string>,
  filters: CombinedInstrumentFilters,
  options?: { excludeColumn?: TableFilterColumnKey }
): boolean {
  const exclude = options?.excludeColumn;
  const cf = filters.columnFilters;
  const st = statusById.get(inst.id);
  const status = st?.status ?? "exempt";
  const daysRemaining = st?.daysRemaining ?? null;

  // Global search query always applies
  const globalQ = filters.searchQuery.trim().toLowerCase();
  if (globalQ) {
    const hay = searchIndexById.get(inst.id) || "";
    if (!hay.includes(globalQ)) return false;
  }

  // Column: 效期状态 (Status — supports multi-select synced with sidebar statusFilter)
  const skipStatusForNextCal =
    exclude === "nextCal" &&
    filters.expiryFilter === "expired" &&
    (filters.statusFilter === "expired" ||
      (cf.statuses.length === 1 && cf.statuses[0] === "expired"));
  if (exclude !== "status" && !skipStatusForNextCal) {
    if (cf.statuses.length > 0) {
      if (!cf.statuses.includes(status)) return false;
    } else if (filters.statusFilter !== "all" && status !== filters.statusFilter) {
      return false;
    }
  }

  // Column: 下次校验 (Next Cal / Expiry)
  const skipExpiryForStatus =
    exclude === "status" &&
    filters.expiryFilter === "expired" &&
    (filters.statusFilter === "expired" ||
      (cf.statuses.length === 1 && cf.statuses[0] === "expired"));
  if (exclude !== "nextCal") {
    if (!skipExpiryForStatus) {
      if (filters.expiryFilter === "expired") {
        if (status !== "expired") return false;
      } else if (typeof filters.expiryFilter === "number") {
        if (
          daysRemaining === null ||
          daysRemaining < 0 ||
          daysRemaining > filters.expiryFilter
        ) {
          return false;
        }
      }
    }

    const nextCal = getEffectiveNextCalDate(inst);
    if (cf.nextCalPresence === "has_date" && !nextCal) return false;
    if (cf.nextCalPresence === "no_date" && nextCal !== "") return false;
    if (!matchesDateRange(nextCal, cf.nextCalFrom, cf.nextCalTo)) return false;
  }

  // Column: 设备与使用部门 (Multi-select Equipment Name + Multi-select Department)
  if (exclude !== "equipment") {
    if (cf.departments.length > 0) {
      if (!cf.departments.includes(getNormalizedDeptKey(inst))) return false;
    }
    if (cf.names.length > 0) {
      if (!cf.names.includes(getNormalizedNameKey(inst))) return false;
    }
  }

  // Column: 编号 / 型号规格 (Multi-select Serial No. + Multi-select Model/Spec)
  if (exclude !== "serial") {
    if (cf.serialNos.length > 0) {
      if (!cf.serialNos.includes(getNormalizedSerialKey(inst))) return false;
    }
    if (cf.modelSpecs.length > 0) {
      if (!cf.modelSpecs.includes(getNormalizedSpecKey(inst))) return false;
    }
  }

  // Column: 存放位置 (Multi-select Location + Photo presence)
  if (exclude !== "location") {
    if (cf.locations.length > 0) {
      if (!cf.locations.includes(getNormalizedLocationKey(inst))) return false;
    }
    if (cf.photoFilter === "has_photo" && !inst.photoPath.trim()) return false;
    if (cf.photoFilter === "no_photo" && inst.photoPath.trim() !== "") return false;
  }

  // Column: 上次校验 / 周期 (Method + Multi-select Cycle + Date range)
  if (exclude !== "lastCal") {
    if (
      filters.calTypeFilter !== "all" &&
      inst.calibrationType !== filters.calTypeFilter
    ) {
      return false;
    }
    if (cf.cycles.length > 0) {
      if (!cf.cycles.includes(getEffectiveCycleKey(inst))) return false;
    }
    if (cf.lastCalFrom || cf.lastCalTo) {
      const lastCal = normalizeYmd(inst.lastCalDate);
      if (!matchesDateRange(lastCal, cf.lastCalFrom, cf.lastCalTo)) return false;
    }
  }

  // Column: 校验报告 (Reports has/none)
  if (exclude !== "report") {
    if (cf.reportFilter === "has" && inst.reportCount <= 0) return false;
    if (cf.reportFilter === "none" && inst.reportCount > 0) return false;
  }

  return true;
}

export function compareSerialStrings(a: string, b: string): number {
  const aHas = hasMeaningfulValue(a);
  const bHas = hasMeaningfulValue(b);
  if (aHas && !bHas) return -1;
  if (!aHas && bHas) return 1;
  if (aHas && bHas) {
    return serialCollator.compare(a.trim(), b.trim());
  }
  return 0;
}

export function compareBySerialNo(
  a: Pick<Instrument, "serialNo" | "seqNo" | "id">,
  b: Pick<Instrument, "serialNo" | "seqNo" | "id">
): number {
  const cmp = compareSerialStrings(a.serialNo, b.serialNo);
  if (cmp !== 0) return cmp;
  return a.seqNo - b.seqNo || a.id - b.id;
}

export function sortInstruments(
  list: Instrument[],
  sortMode: SortMode,
  statusById: Map<number, InstrumentStatusInfo>
): Instrument[] {
  if (sortMode === "expiry") {
    return [...list].sort((a, b) => {
      const da = statusById.get(a.id)?.daysRemaining ?? Number.MAX_SAFE_INTEGER;
      const db = statusById.get(b.id)?.daysRemaining ?? Number.MAX_SAFE_INTEGER;
      return da - db || a.seqNo - b.seqNo || a.id - b.id;
    });
  }
  if (sortMode === "name") {
    return [...list].sort(
      (a, b) =>
        a.name.localeCompare(b.name, "zh-CN") || a.seqNo - b.seqNo || a.id - b.id
    );
  }
  if (sortMode === "serial") {
    return [...list].sort(compareBySerialNo);
  }
  return list;
}

export function getMonthDateRange(monthOffset = 0, baseDate = new Date()): {
  from: string;
  to: string;
} {
  const year = baseDate.getFullYear();
  const month = baseDate.getMonth() + monthOffset;
  const start = new Date(year, month, 1);
  const end = new Date(year, month + 1, 0);
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
      d.getDate()
    ).padStart(2, "0")}`;
  return { from: fmt(start), to: fmt(end) };
}
