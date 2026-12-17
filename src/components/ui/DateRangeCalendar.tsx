import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { Calendar, ChevronDown, ChevronLeft, ChevronRight, X } from "lucide-react";
import { GlassTabs } from "@/components/liquid-glass";
import { useI18n } from "@/lib/i18n";
import { POPOVER_MOTION } from "@/lib/motion";
import { getTodayStr } from "@/lib/status";
import { normalizeYmd } from "@/lib/tableFilters";
import { cn, getTitlebarSafeTop } from "@/lib/utils";

export type CalendarSelectionMode = "single" | "range";
type CalendarPanelView = "days" | "months" | "years";

export interface DateRangeCalendarProps {
  from: string;
  to: string;
  onChange: (from: string, to: string) => void;
  /** When false, renders a clean single-day picker without the Single/Range toggle. Default true. */
  allowRange?: boolean;
  /** Show a quick "Today" shortcut button in the footer (great for form pickers). */
  showTodayAction?: boolean;
  className?: string;
}

const WEEKDAYS_ZH = ["一", "二", "三", "四", "五", "六", "日"] as const;
const WEEKDAYS_EN = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"] as const;
const MONTHS_ZH = [
  "1月",
  "2月",
  "3月",
  "4月",
  "5月",
  "6月",
  "7月",
  "8月",
  "9月",
  "10月",
  "11月",
  "12月",
] as const;
const MONTHS_EN_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;
const MONTHS_EN_FULL = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

function parseYmdParts(ymd: string): { year: number; month: number; day: number } | null {
  const norm = normalizeYmd(ymd);
  if (!norm) return null;
  const [y, m, d] = norm.split("-").map(Number);
  return { year: y, month: m - 1, day: d };
}

function formatYmd(year: number, monthIndex: number, day: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function inferInitialMode(
  from: string,
  to: string,
  allowRange: boolean
): CalendarSelectionMode {
  if (!allowRange) return "single";
  const nf = normalizeYmd(from);
  const nt = normalizeYmd(to);
  if (nf && nt && nf === nt) return "single";
  return "range";
}

function yearBlockStart(year: number): number {
  return 2020 + Math.floor((year - 2020) / 12) * 12;
}

interface DayCell {
  dateStr: string | null;
  day: number | null;
  col: number;
  isFirstOfMonth?: boolean;
  isLastOfMonth?: boolean;
}

export const DateRangeCalendar: React.FC<DateRangeCalendarProps> = ({
  from,
  to,
  onChange,
  allowRange = true,
  showTodayAction = false,
  className,
}) => {
  const { t, isEn } = useI18n();
  const todayStr = useMemo(() => getTodayStr(), []);
  const todayParts = useMemo(
    () =>
      parseYmdParts(todayStr) ?? {
        year: new Date().getFullYear(),
        month: new Date().getMonth(),
        day: new Date().getDate(),
      },
    [todayStr]
  );

  const normFrom = normalizeYmd(from);
  const normTo = normalizeYmd(to);

  const [mode, setMode] = useState<CalendarSelectionMode>(() =>
    inferInitialMode(normFrom, normTo, allowRange)
  );
  const [panelView, setPanelView] = useState<CalendarPanelView>("days");
  const [viewYear, setViewYear] = useState<number>(() => {
    const p = parseYmdParts(normFrom || normTo);
    return p ? p.year : todayParts.year;
  });
  const [viewMonth, setViewMonth] = useState<number>(() => {
    const p = parseYmdParts(normFrom || normTo);
    return p ? p.month : todayParts.month;
  });
  const [yearPageStart, setYearPageStart] = useState<number>(() =>
    yearBlockStart(parseYmdParts(normFrom || normTo)?.year ?? todayParts.year)
  );
  const [rangeAnchor, setRangeAnchor] = useState<string | null>(null);
  const [hoverDate, setHoverDate] = useState<string | null>(null);

  useEffect(() => {
    if (!allowRange && mode !== "single") {
      setMode("single");
    }
  }, [allowRange, mode]);

  useEffect(() => {
    if (!normFrom && !normTo) {
      setRangeAnchor(null);
    }
  }, [normFrom, normTo]);

  const handleModeChange = (nextMode: CalendarSelectionMode) => {
    setMode(nextMode);
    setRangeAnchor(null);
    setHoverDate(null);
    setPanelView("days");
  };

  const toggleYearView = () => {
    setPanelView((prev) => {
      if (prev === "years") return "days";
      setYearPageStart(yearBlockStart(viewYear));
      return "years";
    });
  };

  const toggleMonthView = () => {
    setPanelView((prev) => (prev === "months" ? "days" : "months"));
  };

  const { visualStart, visualEnd, isPreviewing } = useMemo(() => {
    if (allowRange && mode === "range" && rangeAnchor) {
      if (hoverDate && hoverDate !== rangeAnchor) {
        return hoverDate > rangeAnchor
          ? { visualStart: rangeAnchor, visualEnd: hoverDate, isPreviewing: true }
          : { visualStart: hoverDate, visualEnd: rangeAnchor, isPreviewing: true };
      }
      return { visualStart: rangeAnchor, visualEnd: rangeAnchor, isPreviewing: false };
    }
    if (normFrom && normTo) {
      return normFrom <= normTo
        ? { visualStart: normFrom, visualEnd: normTo, isPreviewing: false }
        : { visualStart: normTo, visualEnd: normFrom, isPreviewing: false };
    }
    if (normFrom) {
      return { visualStart: normFrom, visualEnd: normFrom, isPreviewing: false };
    }
    if (normTo) {
      return { visualStart: normTo, visualEnd: normTo, isPreviewing: false };
    }
    return { visualStart: "", visualEnd: "", isPreviewing: false };
  }, [allowRange, mode, rangeAnchor, hoverDate, normFrom, normTo]);

  const weeks = useMemo<DayCell[][]>(() => {
    const firstWeekdaySun0 = new Date(viewYear, viewMonth, 1).getDay();
    const leadingBlanks = (firstWeekdaySun0 + 6) % 7;
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();

    const rows: DayCell[][] = [];
    let currentRow: DayCell[] = [];

    for (let i = 0; i < leadingBlanks; i++) {
      currentRow.push({ dateStr: null, day: null, col: i });
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const col = currentRow.length;
      currentRow.push({
        dateStr: formatYmd(viewYear, viewMonth, day),
        day,
        col,
        isFirstOfMonth: day === 1,
        isLastOfMonth: day === daysInMonth,
      });
      if (currentRow.length === 7) {
        rows.push(currentRow);
        currentRow = [];
      }
    }
    if (currentRow.length > 0) {
      while (currentRow.length < 7) {
        currentRow.push({ dateStr: null, day: null, col: currentRow.length });
      }
      rows.push(currentRow);
    }
    return rows;
  }, [viewYear, viewMonth]);

  const yearGrid = useMemo(
    () => Array.from({ length: 12 }, (_, idx) => yearPageStart + idx),
    [yearPageStart]
  );

  const stepPrev = () => {
    if (panelView === "years") {
      setYearPageStart((y) => y - 12);
      return;
    }
    if (panelView === "months") {
      setViewYear((y) => y - 1);
      return;
    }
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const stepNext = () => {
    if (panelView === "years") {
      setYearPageStart((y) => y + 12);
      return;
    }
    if (panelView === "months") {
      setViewYear((y) => y + 1);
      return;
    }
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleDayClick = (dateStr: string) => {
    if (!allowRange || mode === "single") {
      if (allowRange && normFrom === dateStr && normTo === dateStr) {
        onChange("", "");
      } else {
        onChange(dateStr, dateStr);
      }
      return;
    }

    if (!rangeAnchor) {
      setRangeAnchor(dateStr);
      onChange(dateStr, dateStr);
    } else {
      const start = dateStr < rangeAnchor ? dateStr : rangeAnchor;
      const end = dateStr < rangeAnchor ? rangeAnchor : dateStr;
      setRangeAnchor(null);
      setHoverDate(null);
      onChange(start, end);
    }
  };

  const handleSelectYear = (yr: number) => {
    setViewYear(yr);
    setPanelView("days");
  };

  const handleSelectMonth = (monthIdx: number) => {
    setViewMonth(monthIdx);
    setPanelView("days");
  };

  const handleSelectToday = () => {
    setViewYear(todayParts.year);
    setViewMonth(todayParts.month);
    setPanelView("days");
    setRangeAnchor(null);
    setHoverDate(null);
    onChange(todayStr, todayStr);
  };

  const handleClear = () => {
    setRangeAnchor(null);
    setHoverDate(null);
    onChange("", "");
  };

  const summaryText = useMemo(() => {
    if (normFrom && normTo) {
      if (normFrom === normTo) return normFrom;
      return `${normFrom} ~ ${normTo}`;
    }
    if (normFrom) return `${normFrom} ~`;
    if (normTo) return `~ ${normTo}`;
    return t("未选择日期", "No date selected");
  }, [normFrom, normTo, t]);

  const hasValue = Boolean(normFrom || normTo);
  const weekdays = isEn ? WEEKDAYS_EN : WEEKDAYS_ZH;

  return (
    <div className={cn("select-none", className)}>
      {/* Top Single / Range Switcher (only shown when range mode is enabled) */}
      {allowRange && (
        <GlassTabs<CalendarSelectionMode>
          aria-label={t("日期选择模式", "Date selection mode")}
          size="xs"
          fullWidth
          value={mode}
          onValueChange={handleModeChange}
          options={[
            { value: "single", label: t("单日", "One day") },
            { value: "range", label: t("范围", "Range") },
          ]}
        />
      )}

      {/* Navigation Header: Clickable Year + Clickable Month + Prev/Next */}
      <div
        className={cn(
          "mb-2 flex items-center justify-between px-0.5",
          allowRange ? "mt-3" : "mt-0.5"
        )}
      >
        {panelView === "years" ? (
          <button
            type="button"
            onClick={() => setPanelView("days")}
            title={t("返回日历视图", "Back to days")}
            className="-ml-1.5 inline-flex items-center gap-1 rounded-md bg-zinc-100 px-1.5 py-0.5 font-mono text-[13px] font-semibold tracking-tight text-zinc-900 tabular-nums transition-colors hover:bg-zinc-200/75 dark:bg-white/[0.1] dark:text-zinc-100 dark:hover:bg-white/[0.16]"
          >
            <span>
              {yearPageStart} – {yearPageStart + 11}
            </span>
            <ChevronDown className="h-3 w-3 rotate-180 opacity-60" />
          </button>
        ) : isEn ? (
          <div className="-ml-1.5 flex items-center gap-0.5">
            <button
              type="button"
              onClick={toggleMonthView}
              title={t("切换月份", "Choose month")}
              className={cn(
                "inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[13px] font-semibold tracking-tight transition-colors",
                panelView === "months"
                  ? "bg-zinc-100 text-zinc-950 dark:bg-white/[0.1] dark:text-white"
                  : "text-zinc-900 hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-white/[0.08]"
              )}
            >
              <span>{MONTHS_EN_FULL[viewMonth]}</span>
            </button>
            <button
              type="button"
              onClick={toggleYearView}
              title={t("切换年份", "Choose year")}
              className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-mono text-[13px] font-semibold tracking-tight text-zinc-900 tabular-nums transition-colors hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-white/[0.08]"
            >
              <span>{viewYear}</span>
              <ChevronDown className="h-3 w-3 opacity-50" />
            </button>
          </div>
        ) : (
          <div className="-ml-1.5 flex items-center gap-0.5">
            <button
              type="button"
              onClick={toggleYearView}
              title="点击选择年份"
              className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[13px] font-semibold tracking-tight text-zinc-900 transition-colors hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-white/[0.08]"
            >
              <span className="font-mono tabular-nums">{viewYear}</span>
              <span>年</span>
              <ChevronDown className="h-3 w-3 opacity-50" />
            </button>
            <button
              type="button"
              onClick={toggleMonthView}
              title="点击选择月份"
              className={cn(
                "inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[13px] font-semibold tracking-tight transition-colors",
                panelView === "months"
                  ? "bg-zinc-100 text-zinc-950 dark:bg-white/[0.1] dark:text-white"
                  : "text-zinc-900 hover:bg-zinc-100 dark:text-zinc-100 dark:hover:bg-white/[0.08]"
              )}
            >
              <span className="font-mono tabular-nums">{viewMonth + 1}</span>
              <span>月</span>
            </button>
          </div>
        )}

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={stepPrev}
            aria-label={
              panelView === "years"
                ? t("上十二年", "Previous 12 years")
                : panelView === "months"
                  ? t("上一年", "Previous year")
                  : t("上个月", "Previous month")
            }
            className="btn-tactile grid size-6 place-items-center rounded-md text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={stepNext}
            aria-label={
              panelView === "years"
                ? t("下十二年", "Next 12 years")
                : panelView === "months"
                  ? t("下一年", "Next year")
                  : t("下个月", "Next month")
            }
            className="btn-tactile grid size-6 place-items-center rounded-md text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-white"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Main Grid Area: Years / Months / Days */}
      {panelView === "years" ? (
        <div className="grid grid-cols-3 gap-1.5 py-1">
          {yearGrid.map((yr) => {
            const isActiveYear = yr === viewYear;
            const isCurrentYear = yr === todayParts.year;
            return (
              <button
                key={yr}
                type="button"
                onClick={() => handleSelectYear(yr)}
                className={cn(
                  "btn-tactile relative flex h-9 items-center justify-center rounded-[8px] border font-mono text-[12px] tabular-nums transition-all duration-150",
                  isActiveYear
                    ? "border-zinc-900 bg-zinc-900 font-semibold text-white shadow-[0_1px_2px_rgba(15,23,42,0.18)] dark:border-white dark:bg-white dark:text-zinc-950 dark:shadow-none"
                    : "border-transparent text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-white/[0.08] dark:hover:text-white"
                )}
              >
                <span>{yr}</span>
                {isCurrentYear && (
                  <span
                    className={cn(
                      "absolute bottom-1 left-1/2 h-[3px] w-[3px] -translate-x-1/2 rounded-full",
                      isActiveYear
                        ? "bg-white/85 dark:bg-zinc-950/80"
                        : "bg-zinc-900 dark:bg-white"
                    )}
                  />
                )}
              </button>
            );
          })}
        </div>
      ) : panelView === "months" ? (
        <div className="grid grid-cols-3 gap-1.5 py-1">
          {(isEn ? MONTHS_EN_SHORT : MONTHS_ZH).map((mLabel, mIdx) => {
            const isActiveMonth = mIdx === viewMonth;
            const isCurrentMonth =
              viewYear === todayParts.year && mIdx === todayParts.month;
            return (
              <button
                key={mIdx}
                type="button"
                onClick={() => handleSelectMonth(mIdx)}
                className={cn(
                  "btn-tactile relative flex h-9 items-center justify-center rounded-[8px] border text-[12px] transition-all duration-150",
                  isActiveMonth
                    ? "border-zinc-900 bg-zinc-900 font-semibold text-white shadow-[0_1px_2px_rgba(15,23,42,0.18)] dark:border-white dark:bg-white dark:text-zinc-950 dark:shadow-none"
                    : "border-transparent text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 dark:text-zinc-300 dark:hover:bg-white/[0.08] dark:hover:text-white"
                )}
              >
                <span>{mLabel}</span>
                {isCurrentMonth && (
                  <span
                    className={cn(
                      "absolute bottom-1 left-1/2 h-[3px] w-[3px] -translate-x-1/2 rounded-full",
                      isActiveMonth
                        ? "bg-white/85 dark:bg-zinc-950/80"
                        : "bg-zinc-900 dark:bg-white"
                    )}
                  />
                )}
              </button>
            );
          })}
        </div>
      ) : (
        <div
          onMouseLeave={() => {
            if (hoverDate) setHoverDate(null);
          }}
        >
          <div className="mb-1 grid grid-cols-7 text-center">
            {weekdays.map((wd) => (
              <span
                key={wd}
                className="py-1 text-[11px] font-medium text-zinc-400 dark:text-zinc-500"
              >
                {wd}
              </span>
            ))}
          </div>

          <div className="space-y-1">
            {weeks.map((week, wIdx) => (
              <div key={wIdx} className="grid grid-cols-7">
                {week.map((cell, cIdx) => {
                  if (!cell.dateStr || cell.day === null) {
                    return <div key={`empty-${wIdx}-${cIdx}`} className="h-8" />;
                  }

                  const dateStr = cell.dateStr;
                  const isToday = dateStr === todayStr;
                  const isStart = visualStart !== "" && dateStr === visualStart;
                  const isEnd = visualEnd !== "" && dateStr === visualEnd;
                  const isEndpoint = isStart || isEnd;
                  const hasSpan =
                    visualStart !== "" &&
                    visualEnd !== "" &&
                    visualStart !== visualEnd;
                  const isInRange =
                    hasSpan && dateStr > visualStart && dateStr < visualEnd;

                  const bandRoundLeft =
                    isStart || cell.col === 0 || cell.isFirstOfMonth;
                  const bandRoundRight =
                    isEnd || cell.col === 6 || cell.isLastOfMonth;

                  const showBand = isInRange || (hasSpan && isEndpoint);

                  return (
                    <div
                      key={dateStr}
                      className={cn(
                        "relative flex h-8 items-center justify-center",
                        showBand &&
                          (isPreviewing
                            ? "bg-zinc-100 dark:bg-white/[0.06]"
                            : "bg-zinc-200/65 dark:bg-white/[0.11]"),
                        showBand && bandRoundLeft && "rounded-l-[8px]",
                        showBand && bandRoundRight && "rounded-r-[8px]"
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => handleDayClick(dateStr)}
                        onMouseEnter={() => {
                          if (allowRange && mode === "range" && rangeAnchor) {
                            setHoverDate(dateStr);
                          }
                        }}
                        aria-pressed={isEndpoint}
                        aria-label={dateStr}
                        className={cn(
                          "relative z-10 flex h-8 w-full items-center justify-center rounded-[8px] font-mono text-[12px] tabular-nums transition-colors duration-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400/50",
                          isEndpoint
                            ? "border border-zinc-900 bg-zinc-900 font-semibold text-white shadow-[0_1px_2px_rgba(15,23,42,0.18)] dark:border-white dark:bg-white dark:text-zinc-950 dark:shadow-none"
                            : isInRange
                              ? "font-medium text-zinc-900 hover:bg-zinc-200/90 dark:text-zinc-100 dark:hover:bg-white/[0.12]"
                              : "text-zinc-800 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-white/[0.08]"
                        )}
                      >
                        <span>{cell.day}</span>
                        {isToday && (
                          <span
                            className={cn(
                              "absolute bottom-[3px] left-1/2 h-[3px] w-[3px] -translate-x-1/2 rounded-full",
                              isEndpoint
                                ? "bg-white/90 dark:bg-zinc-950/85"
                                : "bg-zinc-900 dark:bg-white"
                            )}
                          />
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Footer: Formatted Summary + Optional Today + Clear */}
      <div className="mt-3 flex items-center justify-between gap-2 border-t border-zinc-100 pt-2.5 dark:border-white/[0.08]">
        <span
          className={cn(
            "min-w-0 truncate font-mono text-[11px] tabular-nums",
            hasValue
              ? "font-medium text-zinc-700 dark:text-zinc-200"
              : "text-zinc-400 dark:text-zinc-500"
          )}
          title={summaryText}
        >
          {summaryText}
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          {showTodayAction && (
            <button
              type="button"
              onClick={handleSelectToday}
              className="btn-tactile rounded-lg border border-zinc-200/90 bg-white px-2 py-1 text-[11px] font-medium text-zinc-600 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-colors hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-950 dark:border-white/[0.1] dark:bg-white/[0.05] dark:text-zinc-300 dark:shadow-none dark:hover:bg-white/[0.1] dark:hover:text-white"
            >
              {t("今天", "Today")}
            </button>
          )}
          <button
            type="button"
            disabled={!hasValue}
            onClick={handleClear}
            className="btn-tactile rounded-lg border border-zinc-200/90 bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-colors hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-950 disabled:pointer-events-none disabled:opacity-40 dark:border-white/[0.1] dark:bg-white/[0.05] dark:text-zinc-200 dark:shadow-none dark:hover:bg-white/[0.1] dark:hover:text-white"
          >
            {t("清除", "Clear")}
          </button>
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * DatePickerField — Form input trigger opening a portaled DateRangeCalendar
 * ========================================================================== */

export interface DatePickerFieldProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  clearable?: boolean;
  align?: "left" | "right";
  size?: "sm" | "md";
  className?: string;
}

export const DatePickerField: React.FC<DatePickerFieldProps> = ({
  value,
  onChange,
  placeholder,
  disabled = false,
  clearable = true,
  align = "left",
  size = "md",
  className,
}) => {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    openUp: boolean;
  } | null>(null);

  const displayValue = normalizeYmd(value) || value.trim();
  const resolvedPlaceholder = placeholder ?? t("选择日期", "Select date");

  const updatePos = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const popoverW = 280;
    const estHeight = 336;
    const margin = 10;
    const titlebarSafeTop = getTitlebarSafeTop();
    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const spaceAbove = rect.top - titlebarSafeTop - margin;
    const openUp =
      spaceBelow < estHeight &&
      (spaceAbove >= estHeight || spaceAbove > spaceBelow);

    const rawLeft = align === "right" ? rect.right - popoverW : rect.left;
    const left = Math.max(
      margin,
      Math.min(rawLeft, window.innerWidth - popoverW - margin)
    );

    if (openUp) {
      setPos({
        bottom: window.innerHeight - rect.top + 6,
        left,
        openUp: true,
      });
    } else {
      setPos({
        top: rect.bottom + 6,
        left,
        openUp: false,
      });
    }
  }, [align]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePos();
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && menuRef.current?.contains(e.target)) return;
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
    if (!open) return;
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

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setOpen((v) => !v)}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={cn(
          "group/date inline-flex w-full items-center justify-between gap-2 border text-left transition-all duration-150 select-none focus:outline-none disabled:cursor-not-allowed disabled:opacity-55",
          size === "sm"
            ? "h-8 rounded-lg px-2.5 text-xs"
            : "h-9 rounded-xl px-3 text-xs sm:text-[13px]",
          open
            ? "border-zinc-400 bg-white ring-[3px] ring-zinc-900/[0.06] dark:border-white/25 dark:bg-white/[0.05] dark:ring-white/[0.08]"
            : "border-zinc-200/95 bg-zinc-50/55 hover:border-zinc-300 hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.03] dark:hover:border-white/[0.18] dark:hover:bg-white/[0.05]",
          className
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          <Calendar className="h-3.5 w-3.5 shrink-0 text-zinc-400 transition-colors group-hover/date:text-zinc-600 dark:text-zinc-500 dark:group-hover/date:text-zinc-300" />
          <span
            className={cn(
              "truncate font-mono tabular-nums",
              displayValue
                ? "font-medium text-zinc-900 dark:text-zinc-100"
                : "font-sans text-zinc-400 dark:text-zinc-500"
            )}
          >
            {displayValue || resolvedPlaceholder}
          </span>
        </span>
        {clearable && displayValue && !disabled ? (
          <span
            role="button"
            tabIndex={-1}
            aria-label={t("清除日期", "Clear date")}
            onClick={(e) => {
              e.stopPropagation();
              onChange("");
            }}
            className="rounded-full p-0.5 text-zinc-400 opacity-0 transition-all hover:bg-zinc-200/80 hover:text-zinc-700 group-hover/date:opacity-100 dark:hover:bg-white/[0.12] dark:hover:text-zinc-200"
          >
            <X className="h-3 w-3" />
          </span>
        ) : (
          <ChevronDown
            className={cn(
              "h-3.5 w-3.5 shrink-0 text-zinc-400 transition-transform duration-150",
              open && "rotate-180"
            )}
          />
        )}
      </button>

      {typeof document !== "undefined" &&
        createPortal(
          <AnimatePresence>
            {open && pos && (
              <motion.div
                ref={menuRef}
                role="dialog"
                aria-label={resolvedPlaceholder}
                {...POPOVER_MOTION}
                style={{
                  position: "fixed",
                  top: pos.top,
                  bottom: pos.bottom,
                  left: pos.left,
                  width: 280,
                  transformOrigin: pos.openUp ? "bottom left" : "top left",
                }}
                className="no-print z-[210] overflow-hidden rounded-xl border border-zinc-200/90 bg-white p-3.5 shadow-modal-light dark:border-white/[0.11] dark:bg-[#16161b] dark:shadow-popover"
              >
                <DateRangeCalendar
                  allowRange={false}
                  showTodayAction
                  from={displayValue}
                  to={displayValue}
                  onChange={(nextFrom) => {
                    onChange(nextFrom);
                    setOpen(false);
                  }}
                />
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </>
  );
};
