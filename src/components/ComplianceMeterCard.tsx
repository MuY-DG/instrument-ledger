import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { ChevronDown } from "lucide-react";
import {
  EASE_PRECISION,
  SPRING_GENTLE,
  SPRING_SNAPPY,
  TAP_SCALE_SUBTLE,
} from "@/lib/motion";
import {
  SlidingNumber,
  SpotlightSurface,
} from "@/components/ui/MotionPrimitives";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { ExpiryFilter, StatusFilter } from "@/types";

export interface ComplianceTierSegment {
  id: string;
  label: string;
  days: number;
  color: string;
  count: number;
}

interface ComplianceMeterCardProps {
  collapsed?: boolean;
  dockHost: HTMLDivElement | null;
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
  pct: number;
  onSelect: () => void;
}

interface RingPoint {
  x: number;
  y: number;
}

interface RingDrag {
  pointerId: number;
  start: RingPoint;
  grabOffset: RingPoint;
  point: RingPoint | null;
}

const clamp = (value: number, maximum: number) => Math.max(0, Math.min(value, maximum));

export const ComplianceMeterCard: React.FC<ComplianceMeterCardProps> = ({
  collapsed = false,
  dockHost,
  controlled,
  compliancePct,
  valid,
  expired,
  tierSegments,
  onFilterStatus,
  onFilterExpiry,
}) => {
  const { t, isEn } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [revealedByTouch, setRevealedByTouch] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detailsTop, setDetailsTop] = useState(0);
  const [ringDock, setRingDock] = useState<{ side: "left" | "right"; height: number | null }>({
    side: "left",
    height: null,
  });
  const [dragPoint, setDragPoint] = useState<RingPoint | null>(null);
  const [trackingPointer, setTrackingPointer] = useState(false);
  const railRef = useRef<HTMLDivElement>(null);
  const ringButtonRef = useRef<HTMLButtonElement>(null);
  const detailsRef = useRef<HTMLDivElement>(null);
  const detailsId = useId();
  const touchPointerRef = useRef(false);
  const dragRef = useRef<RingDrag | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    if (collapsed && dockHost) return;
    setRevealedByTouch(false);
    setDetailsOpen(false);
  }, [collapsed, dockHost]);

  useEffect(() => {
    if (!revealedByTouch && !detailsOpen) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node &&
        !ringButtonRef.current?.contains(event.target) &&
        !detailsRef.current?.contains(event.target)) {
        setRevealedByTouch(false);
        setDetailsOpen(false);
      }
    };
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setRevealedByTouch(false);
      setDetailsOpen(false);
      if (detailsOpen) {
        event.preventDefault();
        ringButtonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("keydown", dismissOnEscape);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("keydown", dismissOnEscape);
    };
  }, [detailsOpen, revealedByTouch]);

  useLayoutEffect(() => {
    const rail = railRef.current;
    const button = ringButtonRef.current;
    const details = detailsRef.current;
    if (!detailsOpen || !rail || !button || !details) return;

    const position = () => {
      const trigger = button.getBoundingClientRect();
      const top = trigger.top - rail.getBoundingClientRect().top + (trigger.height - details.offsetHeight) / 2;
      setDetailsTop(clamp(top, rail.clientHeight - details.offsetHeight));
    };
    position();

    const observer = new ResizeObserver(position);
    observer.observe(rail);
    observer.observe(details);
    return () => observer.disconnect();
  }, [detailsOpen, collapsed, dockHost]);

  useEffect(() => {
    if (!trackingPointer) return;

    const finish = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (drag?.pointerId !== event.pointerId) return;
      const rail = railRef.current;
      const button = ringButtonRef.current;
      suppressClickRef.current = drag.point !== null;
      if (drag.point && rail && button) {
        const availableY = rail.clientHeight - button.offsetHeight;
        setRingDock({
          side: drag.point.x + button.offsetWidth / 2 <= rail.clientWidth / 2 ? "left" : "right",
          height: availableY > 0 ? clamp(drag.point.y / availableY, 1) : 0,
        });
      }
      dragRef.current = null;
      setTrackingPointer(false);
      setDragPoint(null);
    };

    const move = (event: PointerEvent) => {
      const drag = dragRef.current;
      const rail = railRef.current;
      const button = ringButtonRef.current;
      if (!rail || !button || drag?.pointerId !== event.pointerId) return;
      if (!drag.point) {
        if (Math.hypot(event.clientX - drag.start.x, event.clientY - drag.start.y) < 4) return;
        setRevealedByTouch(false);
        setDetailsOpen(false);
      }
      const bounds = rail.getBoundingClientRect();
      drag.point = {
        x: clamp(event.clientX - bounds.left - drag.grabOffset.x, rail.clientWidth - button.offsetWidth),
        y: clamp(event.clientY - bounds.top - drag.grabOffset.y, rail.clientHeight - button.offsetHeight),
      };
      setDragPoint(drag.point);
    };

    document.addEventListener("pointermove", move, true);
    document.addEventListener("pointerup", finish, true);
    document.addEventListener("pointercancel", finish, true);
    return () => {
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("pointerup", finish, true);
      document.removeEventListener("pointercancel", finish, true);
    };
  }, [trackingPointer]);

  const startRingDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    const rail = railRef.current;
    if (!rail || !event.isPrimary || event.button !== 0) return;
    const bounds = rail.getBoundingClientRect();
    const button = event.currentTarget;
    const trigger = button.getBoundingClientRect();
    const left = clamp(trigger.left - bounds.left, rail.clientWidth - button.offsetWidth);
    touchPointerRef.current = event.pointerType === "touch";
    suppressClickRef.current = false;
    dragRef.current = {
      pointerId: event.pointerId,
      start: { x: event.clientX, y: event.clientY },
      grabOffset: { x: event.clientX - bounds.left - left, y: event.clientY - trigger.top },
      point: null,
    };
    button.setPointerCapture(event.pointerId);
    setTrackingPointer(true);
  };

  const segments = useMemo<MeterSegment[]>(() => {
    if (controlled <= 0) return [];
    const list: MeterSegment[] = [];
    if (valid > 0) {
      list.push({
        key: "valid",
        label: t("正常有效", "Valid"),
        color: "#10b981",
        count: valid,
        pct: Math.round((valid / controlled) * 100),
        onSelect: () => onFilterStatus("valid"),
      });
    }
    for (const seg of tierSegments) {
      if (seg.count > 0) {
        list.push({
          key: `tier-${seg.id}`,
          label: isEn ? `≤${seg.days}d` : seg.label || `${seg.days}天内`,
          color: seg.color,
          count: seg.count,
          pct: Math.round((seg.count / controlled) * 100),
          onSelect: () => onFilterExpiry(seg.days),
        });
      }
    }
    if (expired > 0) {
      list.push({
        key: "expired",
        label: t("已超期", "Expired"),
        color: "#f43f5e",
        count: expired,
        pct: Math.round((expired / controlled) * 100),
        onSelect: () => onFilterStatus("expired"),
      });
    }
    return list;
  }, [controlled, valid, tierSegments, expired, onFilterStatus, onFilterExpiry, t, isEn]);

  const activeHoverSeg = segments.find((s) => s.key === hoveredKey) || null;

  // Compact segmented circular compliance indicator.
  if (collapsed) {
    if (!dockHost) return null;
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
    } else if (segCount >= 2 && controlled > 0) {
      const visualGap =
        segCount === 2 ? 4.8 : segCount === 3 ? 4.0 : segCount === 4 ? 3.2 : 2.6;
      const gapLen = strokeWidth + visualGap;
      const available = Math.max(segCount * 1.0, circ - segCount * gapLen);
      const minArc = 1.0;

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

    const dockTop = ringDock.height === null
      ? "max(0px, calc(100% - 5.5rem))"
      : `calc(${ringDock.height * 100}% - ${ringDock.height * 2.5}rem)`;

    return createPortal(
      <div ref={railRef} className="pointer-events-none absolute inset-x-0 inset-y-2 select-none">
        <div
          className="compliance-meter-position absolute flex"
          data-dragging={dragPoint !== null}
          style={{
            left: dragPoint?.x ?? (ringDock.side === "left" ? 0 : "calc(100% - 2.5rem)"),
            top: dragPoint?.y ?? dockTop,
          }}
        >
          <button
            ref={ringButtonRef}
            type="button"
            data-revealed={detailsOpen || revealedByTouch || dragPoint !== null}
            data-touch-preview={revealedByTouch}
            data-side={ringDock.side}
            onPointerDown={startRingDrag}
            onClick={(event) => {
              if (event.detail > 0 && suppressClickRef.current) return;
              if (event.detail > 0 && touchPointerRef.current && !detailsOpen && !revealedByTouch) {
                setRevealedByTouch(true);
                return;
              }
              if (detailsOpen) setRevealedByTouch(false);
              setDetailsOpen(!detailsOpen);
            }}
            className="compliance-meter-trigger pointer-events-auto relative flex size-10 cursor-grab touch-none items-center justify-center rounded-full border border-zinc-200 bg-white shadow-hairline active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500 dark:border-white/10 dark:bg-[#1c1c21]"
            aria-label={t(`在控设备合规率 ${compliancePct}%`, `Compliance rate ${compliancePct}%`)}
            aria-expanded={detailsOpen}
            aria-controls={detailsOpen ? detailsId : undefined}
          >
            <svg aria-hidden="true" viewBox="0 0 36 36" className="compliance-meter-ring h-8 w-8 -rotate-90" fill="none">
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
                    className="text-zinc-300 dark:text-zinc-700"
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
                    className="text-zinc-300 dark:text-zinc-700"
                  />
                </>
              )}
            </svg>
            <span className="compliance-meter-value absolute inset-0 flex items-center justify-center text-[9.5px] font-mono font-semibold tabular-nums leading-none text-zinc-700 dark:text-zinc-200">
              {compliancePct}
            </span>
          </button>
        </div>
        {detailsOpen && (
          <div
            ref={detailsRef}
            id={detailsId}
            role="region"
            aria-label={t("在控合规率", "Compliance details")}
            className={cn(
              "pointer-events-auto absolute z-10 w-[11rem] max-h-full overflow-y-auto rounded-xl border border-white/[0.12] bg-zinc-900/95 px-2.5 py-2 text-[11.5px] leading-relaxed text-zinc-100 shadow-elevated dark:bg-zinc-800/95",
              ringDock.side === "left" ? "left-12" : "right-12"
            )}
            style={{ top: detailsTop }}
          >
            <div className="flex items-center justify-between gap-3 font-medium">
              <span>{t("在控合规率", "Compliance")}</span>
              <span className="font-mono">{compliancePct}%</span>
            </div>
            {segments.length > 0 ? (
              <div className="mt-1.5 border-t border-white/10 pt-1">
                {segments.map((seg) => (
                  <button
                    key={seg.key}
                    type="button"
                    className="flex w-full items-center justify-between gap-2 rounded px-0.5 text-left text-[10.5px] hover:bg-white/10 focus-visible:bg-white/10 focus-visible:outline-none"
                    onClick={() => {
                      seg.onSelect();
                      setRevealedByTouch(false);
                      setDetailsOpen(false);
                      ringButtonRef.current?.focus();
                    }}
                  >
                    <span className="inline-flex items-center gap-1.5 text-zinc-300">
                      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: seg.color }} />
                      {seg.label}
                    </span>
                    <span className="shrink-0 font-mono text-zinc-400">{seg.count} · {seg.pct}%</span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="mt-1.5 font-mono text-[10.5px] text-zinc-400">
                {t("受控", "Controlled")} {controlled}
              </div>
            )}
          </div>
        )}
      </div>,
      dockHost
    );
  }

  return (
    <div className="px-3 pb-3">
      <SpotlightSurface
        spotlightColor="rgba(79, 70, 229, 0.065)"
        radius={180}
        className="p-3 rounded-xl bg-white/90 dark:bg-white/[0.03] border border-zinc-200/85 dark:border-white/[0.07] shadow-tactile space-y-2.5"
      >
        {/* Header Row — clickable to toggle detailed breakdown */}
        <button
          type="button"
          onClick={() => segments.length > 0 && setExpanded((v) => !v)}
          className="w-full flex items-center justify-between gap-2 text-left group focus:outline-none"
          title={segments.length > 0 ? "点击展开各状态占比明细" : undefined}
        >
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400 group-hover:text-zinc-800 dark:group-hover:text-zinc-200 transition-colors">
            <span>{t("在控设备合规率", "Compliance Rate")}</span>
            {segments.length > 0 && (
              <motion.span
                animate={{ rotate: expanded ? 180 : 0 }}
                transition={SPRING_SNAPPY}
                className="inline-flex items-center text-zinc-400"
              >
                <ChevronDown className="h-3 w-3" />
              </motion.span>
            )}
          </span>
          <SlidingNumber
            value={compliancePct}
            suffix="%"
            className="text-sm font-semibold font-mono text-zinc-900 dark:text-white"
          />
        </button>

        {/* Interactive Multi-Segment Storage-Meter Style Bar */}
        <div
          className="h-2 w-full rounded-full bg-zinc-200/80 dark:bg-white/[0.07] overflow-hidden flex gap-[2px] p-[1px]"
          onMouseLeave={() => setHoveredKey(null)}
        >
          {segments.length > 0 ? (
            segments.map((seg) => {
              const isHovered = hoveredKey === seg.key;
              const isDimmed = hoveredKey !== null && !isHovered;
              return (
                <motion.button
                  key={seg.key}
                  type="button"
                  initial={false}
                  animate={{
                    width: `${(seg.count / controlled) * 100}%`,
                    opacity: isDimmed ? 0.35 : 1,
                    scaleY: isHovered ? 1.25 : 1,
                  }}
                  transition={{
                    width: { duration: 0.45, ease: EASE_PRECISION },
                    opacity: { duration: 0.14 },
                    scaleY: SPRING_SNAPPY,
                  }}
                  onMouseEnter={() => setHoveredKey(seg.key)}
                  onClick={seg.onSelect}
                  aria-label={`${seg.label} ${seg.count} 台（${seg.pct}%），点击筛选`}
                  className="h-full rounded-full min-w-[4px] cursor-pointer focus:outline-none"
                  style={{ backgroundColor: seg.color }}
                />
              );
            })
          ) : (
            <div className="h-full w-full bg-zinc-300/60 dark:bg-zinc-700/50 rounded-full" />
          )}
        </div>

        {/* Live Hover Readout OR Default Footer */}
        <div className="h-4 flex items-center justify-between text-[10.5px] font-mono tabular-nums overflow-hidden">
          <AnimatePresence mode="wait" initial={false}>
            {activeHoverSeg ? (
              <motion.div
                key={`hover-${activeHoverSeg.key}`}
                initial={{ opacity: 0, y: 5 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -5 }}
                transition={{ duration: 0.14, ease: EASE_PRECISION }}
                className="w-full flex items-center justify-between gap-2"
              >
                <span className="inline-flex items-center gap-1.5 font-sans text-zinc-700 dark:text-zinc-200 font-medium truncate">
                  <span
                    className="h-1.5 w-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: activeHoverSeg.color }}
                  />
                  <span className="truncate">{activeHoverSeg.label}</span>
                </span>
                <span className="text-zinc-600 dark:text-zinc-300 shrink-0">
                  {isEn
                    ? `${activeHoverSeg.count} · ${activeHoverSeg.pct}%`
                    : `${activeHoverSeg.count} 台 · ${activeHoverSeg.pct}%`}
                </span>
              </motion.div>
            ) : (
              <motion.div
                key="summary"
                initial={{ opacity: 0, y: 5 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -5 }}
                transition={{ duration: 0.14, ease: EASE_PRECISION }}
                className="w-full flex items-center justify-between text-zinc-400 dark:text-zinc-500"
              >
                <span>{t(`受控 ${controlled}`, `Tracked ${controlled}`)}</span>
                <span>
                  {expired > 0
                    ? t(`${expired} 台待复校`, `${expired} overdue`)
                    : t("效期状态良好", "All up to date")}
                </span>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Expandable Per-Segment Breakdown List (Storage Meter detail view) */}
        <AnimatePresence initial={false}>
          {expanded && segments.length > 0 && (
            <motion.div
              key="meter-breakdown"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={SPRING_GENTLE}
              className="overflow-hidden"
            >
              <div className="pt-2 border-t border-zinc-200/75 dark:border-white/[0.06] space-y-1">
                {segments.map((seg) => {
                  const active = hoveredKey === seg.key;
                  return (
                    <motion.button
                      key={seg.key}
                      type="button"
                      whileTap={TAP_SCALE_SUBTLE}
                      transition={SPRING_SNAPPY}
                      onMouseEnter={() => setHoveredKey(seg.key)}
                      onMouseLeave={() => setHoveredKey(null)}
                      onClick={seg.onSelect}
                      className={cn(
                        "w-full px-1.5 py-1 rounded-lg flex items-center justify-between gap-2 text-[11px] transition-colors",
                        active
                          ? "bg-zinc-100/95 dark:bg-white/[0.07] text-zinc-950 dark:text-white"
                          : "text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100/70 dark:hover:bg-white/[0.05]"
                      )}
                    >
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <span
                          className="h-2 w-2 rounded-full shrink-0"
                          style={{ backgroundColor: seg.color }}
                        />
                        <span className="truncate font-medium">{seg.label}</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-[10.5px] text-zinc-500 dark:text-zinc-400 shrink-0">
                        <span className="text-zinc-800 dark:text-zinc-200 font-semibold">
                          {seg.count}
                        </span>
                        <span className="w-7 text-right">{seg.pct}%</span>
                      </span>
                    </motion.button>
                  );
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </SpotlightSurface>
    </div>
  );
};
