import { useEffect, useId, useRef, useState } from "react";
import { motion } from "motion/react";
import { EASE_PRECISION } from "@/lib/motion";
import { useI18n } from "@/lib/i18n";
import type { ExpiryFilter, StatusFilter } from "@/types";

interface ComplianceTierSegment {
  id: string;
  label: string;
  days: number;
  color: string;
  count: number;
}

interface ComplianceIndicatorProps {
  controlled: number;
  compliancePct: number;
  valid: number;
  expired: number;
  tierSegments: ComplianceTierSegment[];
  onFilterStatus: (status: StatusFilter) => void;
  onFilterExpiry: (filter: ExpiryFilter) => void;
}

interface MeterSegment {
  key: string;
  label: string;
  color: string;
  count: number;
  onSelect: () => void;
}

export function ComplianceIndicator({
  controlled,
  compliancePct,
  valid,
  expired,
  tierSegments,
  onFilterStatus,
  onFilterExpiry,
}: ComplianceIndicatorProps) {
  const { t, isEn } = useI18n();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const detailsId = useId();

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", dismiss, true);
    return () => document.removeEventListener("pointerdown", dismiss, true);
  }, [open]);

  const segments: MeterSegment[] = [];
  if (controlled > 0) {
    if (valid > 0) {
      segments.push({
        key: "valid",
        label: t("正常有效", "Valid"),
        color: "#10b981",
        count: valid,
        onSelect: () => onFilterStatus("valid"),
      });
    }
    for (const seg of tierSegments) {
      if (seg.count > 0) {
        segments.push({
          key: `tier-${seg.id}`,
          label: isEn ? `≤${seg.days}d` : seg.label || `${seg.days}天内`,
          color: seg.color,
          count: seg.count,
          onSelect: () => onFilterExpiry(seg.days),
        });
      }
    }
    if (expired > 0) {
      segments.push({
        key: "expired",
        label: t("已超期", "Expired"),
        color: "#f43f5e",
        count: expired,
        onSelect: () => onFilterStatus("expired"),
      });
    }
  }

  const r = 13.5;
  const strokeWidth = 3;
  const circ = 2 * Math.PI * r;
  const segCount = segments.length;

  const ringArcs: Array<{
    key: string;
    color: string;
    arcLen: number;
    offset: number;
  }> = [];

  if (segCount === 1) {
    ringArcs.push({
      key: segments[0].key,
      color: segments[0].color,
      arcLen: circ - strokeWidth - 2,
      offset: 0,
    });
  } else if (segCount >= 2) {
    const visualGap =
      segCount === 2 ? 4.8 : segCount === 3 ? 4.0 : segCount === 4 ? 3.2 : 2.6;
    const gapLen = strokeWidth + visualGap;
    const available = Math.max(segCount, circ - segCount * gapLen);
    const minArc = 1;

    const lens = segments.map((s) => (s.count / controlled) * available);
    let deficit = 0;
    for (let i = 0; i < lens.length; i++) {
      if (lens[i] < minArc) {
        deficit += minArc - lens[i];
        lens[i] = minArc;
      }
    }
    if (deficit > 0) {
      const surplusTotal = lens.reduce(
        (acc, len) => acc + Math.max(0, len - minArc),
        0
      );
      if (surplusTotal > 0) {
        for (let i = 0; i < lens.length; i++) {
          const surplus = Math.max(0, lens[i] - minArc);
          if (surplus > 0) {
            lens[i] -= (surplus / surplusTotal) * deficit;
          }
        }
      }
    }

    let cursor = 0;
    for (let i = 0; i < segCount; i++) {
      const arcLen = Math.max(0.5, lens[i]);
      ringArcs.push({
        key: segments[i].key,
        color: segments[i].color,
        arcLen,
        offset: -cursor,
      });
      cursor += arcLen + gapLen;
    }
  }

  const label = t("在控设备合规率", "Compliance rate");
  const rate = controlled > 0 ? `${compliancePct}%` : "—";
  const triggerLabel = controlled > 0
    ? `${label} ${rate}`
    : `${label} · ${t("无在控设备", "No tracked devices")}`;

  return (
    <div
      ref={rootRef}
      className="relative flex shrink-0"
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (!open || event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label={triggerLabel}
        aria-expanded={open}
        aria-controls={open ? detailsId : undefined}
        title={open ? undefined : triggerLabel}
        onClick={() => setOpen((value) => !value)}
        className="btn-tactile group grid size-7 place-items-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500"
      >
        <span
          aria-hidden="true"
          className="relative grid size-[22px] place-items-center rounded-full border border-zinc-200 bg-white shadow-hairline group-hover:border-zinc-300 dark:border-white/10 dark:bg-[#1c1c21] dark:group-hover:border-white/20"
        >
          <svg aria-hidden="true" viewBox="0 0 36 36" className="size-[18px] -rotate-90" fill="none">
            {ringArcs.length > 0 ? (
              ringArcs.map((arc) => (
                <motion.circle
                  key={arc.key}
                  cx="18"
                  cy="18"
                  r={r}
                  stroke={arc.color}
                  strokeWidth={strokeWidth}
                  strokeLinecap="round"
                  initial={false}
                  animate={{
                    strokeDasharray: `${arc.arcLen} ${Math.max(0, circ - arc.arcLen)}`,
                    strokeDashoffset: arc.offset,
                  }}
                  transition={{ duration: 0.45, ease: EASE_PRECISION }}
                />
              ))
            ) : (
              <>
                <circle
                  cx="18"
                  cy="18"
                  r={r}
                  stroke="currentColor"
                  strokeWidth={strokeWidth}
                  strokeLinecap="round"
                  strokeDasharray={`${circ * 0.28} ${circ * 0.72}`}
                  strokeDashoffset={0}
                  className="text-zinc-300 dark:text-zinc-600"
                />
                <circle
                  cx="18"
                  cy="18"
                  r={r}
                  stroke="currentColor"
                  strokeWidth={strokeWidth}
                  strokeLinecap="round"
                  strokeDasharray={`${circ * 0.52} ${circ * 0.48}`}
                  strokeDashoffset={-(circ * 0.38)}
                  className="text-zinc-300 dark:text-zinc-600"
                />
              </>
            )}
          </svg>
          {controlled > 0 && (
            <span className="absolute inset-0 grid place-items-center font-mono text-[6px] font-semibold leading-none text-zinc-700 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 group-aria-expanded:opacity-100 dark:text-zinc-200">
              {compliancePct}
            </span>
          )}
        </span>
      </button>

      {open && (
        <div
          id={detailsId}
          role="group"
          aria-label={label}
          className="absolute bottom-full left-0 z-40 mb-2 w-52 rounded-xl border border-zinc-200/90 bg-white p-2 text-xs shadow-modal-light dark:border-white/[0.12] dark:bg-[#16161b] dark:shadow-popover"
        >
          <div className="flex items-center justify-between gap-2 px-1.5 font-semibold text-zinc-900 dark:text-zinc-100">
            <span>{label}</span>
            <span className="font-mono tabular-nums">{rate}</span>
          </div>
          <p className="px-1.5 pt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
            {controlled > 0
              ? t(`受控 ${controlled} 台`, `${controlled} tracked`)
              : t("无在控设备", "No tracked devices")}
          </p>
          {segments.length > 0 && (
            <div className="mt-1.5 max-h-40 overflow-y-auto border-t border-zinc-200/75 pt-1 dark:border-white/[0.08]">
              {segments.map((segment) => (
                <button
                  key={segment.key}
                  type="button"
                  onClick={() => {
                    segment.onSelect();
                    setOpen(false);
                    triggerRef.current?.focus();
                  }}
                  className="btn-tactile flex w-full items-center justify-between gap-2 rounded-md px-1.5 py-1.5 text-left text-zinc-700 hover:bg-zinc-100 focus-visible:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-white/[0.08] dark:focus-visible:bg-white/[0.08]"
                >
                  <span className="inline-flex min-w-0 items-center gap-2">
                    <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: segment.color }} />
                    <span className="truncate">{segment.label}</span>
                  </span>
                  <span className="shrink-0 font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                    {segment.count} · {Math.round((segment.count / controlled) * 100)}%
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
