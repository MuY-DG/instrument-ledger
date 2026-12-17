import { buildInstrumentStatusMap } from "../src/lib/status";
import {
  DEFAULT_TABLE_COLUMN_FILTERS,
  EMPTY_FILTER_VALUE,
  compareBySerialNo,
  getMonthDateRange,
  hasActiveTableColumnFilters,
  isColumnFilterActive,
  matchesInstrumentFilters,
  sortInstruments,
  type CombinedInstrumentFilters,
} from "../src/lib/tableFilters";
import { DEFAULT_WARNING_THRESHOLDS } from "../src/lib/thresholdColors";
import type { Instrument, TableColumnFilters } from "../src/types";

function dateOffset(daysFromToday: number): string {
  const dt = new Date();
  dt.setDate(dt.getDate() + daysFromToday);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const d = String(dt.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function assert(cond: boolean, msg: string) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

function makeInstrument(partial: Partial<Instrument> & { id: number }): Instrument {
  return {
    category: "gauge",
    seqNo: partial.id,
    department: "品质部",
    name: `设备-${partial.id}`,
    purchaseDate: "",
    serialNo: `SN-${partial.id}`,
    modelSpec: "M-100",
    location: "三楼检测室",
    calibrationType: "external",
    recordType: "校准报告",
    lastCalDate: "2026-06-08",
    calCycleMonths: 12,
    nextCalDate: dateOffset(120),
    exemptCalibration: false,
    remark: "",
    supplier: "",
    contactPerson: "",
    contactPhone: "",
    calAgency: "",
    photoPath: "",
    reportCount: 0,
    latestReportId: null,
    latestReportName: null,
    latestReportExt: null,
    createdAt: "",
    updatedAt: "",
    ...partial,
  };
}

function makeFilters(
  overrides?: Partial<CombinedInstrumentFilters> & {
    cf?: Partial<TableColumnFilters>;
  }
): CombinedInstrumentFilters {
  const { cf, ...rest } = overrides ?? {};
  return {
    statusFilter: "all",
    expiryFilter: "all",
    calTypeFilter: "all",
    searchQuery: "",
    columnFilters: {
      ...DEFAULT_TABLE_COLUMN_FILTERS,
      ...cf,
    },
    ...rest,
  };
}

const fixtures: Instrument[] = [
  makeInstrument({
    id: 1,
    seqNo: 1,
    name: "大理石平台",
    department: "品质部",
    serialNo: "DLS-10",
    modelSpec: "(1800*800)mm",
    location: "A栋检测室",
    photoPath: "photos/1.jpg",
    calibrationType: "external",
    lastCalDate: "2026-01-15",
    calCycleMonths: 12,
    nextCalDate: dateOffset(150),
    reportCount: 2,
    remark: "已核对",
  }),
  makeInstrument({
    id: 2,
    seqNo: 2,
    name: "大理石平台",
    department: "品质部",
    serialNo: "DLS-2",
    modelSpec: "",
    location: "B栋检测室",
    photoPath: "",
    calibrationType: "internal",
    lastCalDate: "2026-06-08",
    calCycleMonths: 6,
    nextCalDate: dateOffset(12),
    reportCount: 0,
    remark: "待更新编号",
  }),
  makeInstrument({
    id: 3,
    seqNo: 3,
    name: "百格刀",
    department: "CCS车间",
    serialNo: "BGD-001",
    modelSpec: "QHF",
    location: "",
    photoPath: "",
    calibrationType: "external",
    lastCalDate: "2025-05-01",
    calCycleMonths: 12,
    nextCalDate: dateOffset(-10),
    reportCount: 1,
  }),
  makeInstrument({
    id: 4,
    seqNo: 4,
    name: "UV能量计",
    department: "",
    serialNo: "/",
    modelSpec: "LS128",
    location: "三楼检测室",
    photoPath: "photos/4.jpg",
    calibrationType: "exempt",
    lastCalDate: "",
    calCycleMonths: 0,
    nextCalDate: "",
    exemptCalibration: true,
    reportCount: 0,
  }),
  makeInstrument({
    id: 5,
    seqNo: 5,
    name: "保压机",
    department: "CCS车间",
    serialNo: "128004369",
    modelSpec: "VST-50E",
    location: "A栋检测室",
    photoPath: "",
    calibrationType: "external",
    lastCalDate: "2026-3-9",
    calCycleMonths: 24,
    nextCalDate: dateOffset(40),
    reportCount: 0,
  }),
  makeInstrument({
    id: 6,
    seqNo: 6,
    name: "粗糙度测试仪",
    department: "品质部",
    serialNo: "",
    modelSpec: "SJ-210",
    location: "三楼检测室",
    photoPath: "",
    calibrationType: "external",
    lastCalDate: "2026-06-08",
    calCycleMonths: 12,
    nextCalDate: dateOffset(90),
    reportCount: 3,
  }),
];

const statusById = buildInstrumentStatusMap(fixtures, DEFAULT_WARNING_THRESHOLDS);
const searchIndexById = new Map<number, string>(
  fixtures.map((i) => [
    i.id,
    [i.name, i.serialNo, i.modelSpec, i.department, i.location, i.remark]
      .join(" ")
      .toLowerCase(),
  ])
);

const filterIds = (
  filters: CombinedInstrumentFilters,
  opts?: { excludeColumn?: Parameters<typeof matchesInstrumentFilters>[4] extends { excludeColumn?: infer C } ? C : never }
) =>
  fixtures
    .filter((i) =>
      matchesInstrumentFilters(i, statusById, searchIndexById, filters, opts)
    )
    .map((i) => i.id);

// 1. Natural serial sorting
const bySerial = sortInstruments(fixtures, "serial", statusById);
assert(
  JSON.stringify(bySerial.map((i) => i.id)) === JSON.stringify([5, 3, 2, 1, 4, 6]),
  `Expected serial order [5,3,2,1,4,6], got ${JSON.stringify(bySerial.map((i) => i.id))}`
);
assert(
  compareBySerialNo(
    { serialNo: "DCJ-2", seqNo: 1, id: 1 },
    { serialNo: "DCJ-10", seqNo: 2, id: 2 }
  ) < 0,
  "DCJ-2 should sort before DCJ-10"
);

// 2. Report presence filter (校验报告按有无筛选)
assert(
  JSON.stringify(filterIds(makeFilters({ cf: { reportFilter: "has" } }))) ===
    JSON.stringify([1, 3, 6]),
  "hasReport failed"
);
assert(
  JSON.stringify(filterIds(makeFilters({ cf: { reportFilter: "none" } }))) ===
    JSON.stringify([2, 4, 5]),
  "noReport failed"
);

// 3. Multi-select Equipment Names + Multi-select Departments
assert(
  JSON.stringify(
    filterIds(makeFilters({ cf: { names: ["大理石平台", "百格刀"] } }))
  ) === JSON.stringify([1, 2, 3]),
  "multi-select names failed"
);
assert(
  JSON.stringify(
    filterIds(makeFilters({ cf: { departments: ["CCS车间", EMPTY_FILTER_VALUE] } }))
  ) === JSON.stringify([3, 4, 5]),
  "multi-select departments with empty failed"
);
assert(
  JSON.stringify(
    filterIds(
      makeFilters({
        cf: { names: ["大理石平台", "百格刀"], departments: ["CCS车间"] },
      })
    )
  ) === JSON.stringify([3]),
  "combined name + department filter failed"
);

// 4. Multi-select Serial Numbers + Model/Specs (including missing values)
assert(
  JSON.stringify(
    filterIds(makeFilters({ cf: { serialNos: ["DLS-2", EMPTY_FILTER_VALUE] } }))
  ) === JSON.stringify([2, 4, 6]),
  "multi-select serialNos with missing failed"
);
assert(
  JSON.stringify(
    filterIds(makeFilters({ cf: { modelSpecs: ["QHF", EMPTY_FILTER_VALUE] } }))
  ) === JSON.stringify([2, 3]),
  "multi-select modelSpecs with missing failed"
);

// 5. Location multi-select + photo filter
assert(
  JSON.stringify(
    filterIds(makeFilters({ cf: { locations: ["A栋检测室", EMPTY_FILTER_VALUE] } }))
  ) === JSON.stringify([1, 3, 5]),
  "locations multi-select failed"
);
assert(
  JSON.stringify(filterIds(makeFilters({ cf: { photoFilter: "has_photo" } }))) ===
    JSON.stringify([1, 4]),
  "has_photo failed"
);

// 6. Multi-select Cycles + Last Cal date range
assert(
  JSON.stringify(filterIds(makeFilters({ cf: { cycles: ["6", "24", "none"] } }))) ===
    JSON.stringify([2, 4, 5]),
  "multi-select cycles failed"
);
assert(
  JSON.stringify(
    filterIds(
      makeFilters({ cf: { lastCalFrom: "2026-03-01", lastCalTo: "2026-03-31" } })
    )
  ) === JSON.stringify([5]),
  "lastCal March 2026 range failed"
);

// 7. Multi-select Statuses + cross-filter expired sync
assert(
  JSON.stringify(
    filterIds(makeFilters({ cf: { statuses: ["warning", "expired"] } }))
  ) === JSON.stringify([2, 3, 5]),
  "multi-select statuses (warning + expired) failed"
);
const crossStatusPool = filterIds(
  makeFilters({
    statusFilter: "expired",
    expiryFilter: "expired",
    cf: { statuses: ["expired"] },
  }),
  { excludeColumn: "status" }
);
assert(
  crossStatusPool.length === fixtures.length,
  `Expected cross-filter status pool ${fixtures.length}, got ${crossStatusPool.length}`
);

// 8. Active state helpers & month range
assert(!hasActiveTableColumnFilters(DEFAULT_TABLE_COLUMN_FILTERS), "Default must be inactive");
assert(
  isColumnFilterActive("equipment", makeFilters({ cf: { names: ["百格刀"] } })),
  "equipment column should be active"
);
assert(
  isColumnFilterActive("serial", makeFilters({ cf: { modelSpecs: ["QHF"] } })),
  "serial column should be active"
);
const feb2026 = getMonthDateRange(0, new Date(2026, 1, 15));
assert(
  feb2026.from === "2026-02-01" && feb2026.to === "2026-02-28",
  "Feb 2026 range failed"
);

console.log("All multi-select table filter & serial sort tests passed!");
