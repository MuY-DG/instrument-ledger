import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowLeft,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  MonitorDown,
  Power,
  Unlock,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { InfoTip } from "@/components/InfoTip";
import {
  EASE_PRECISION,
  SPRING_SNAPPY,
  TAP_SCALE,
  TAP_SCALE_SUBTLE,
} from "@/lib/motion";
import { ModalShell } from "@/components/ui/MotionPrimitives";
import {
  PrecisionCheckbox,
  PrecisionSelect,
  PrecisionSwitch,
} from "@/components/ui/FormControls";
import {
  InteractiveSwallowLogo,
  type InteractiveSwallowHandle,
} from "@/components/ui/InteractiveSwallowLogo";
import type { AuthStatus } from "@/types";

/** Live RFC 6238 30-second TOTP countdown (returns 1..30). */
function useTotpRemainingSeconds(active: boolean): number {
  const compute = () => 30 - (Math.floor(Date.now() / 1000) % 30);
  const [remaining, setRemaining] = useState<number>(compute);

  useEffect(() => {
    if (!active) return;
    setRemaining(compute());
    const id = window.setInterval(() => {
      setRemaining(compute());
    }, 250);
    return () => window.clearInterval(id);
  }, [active]);

  return remaining;
}

interface AuthCardBrandHeaderProps {
  title?: string;
  subtitle: string;
  verified?: boolean;
  verifying?: boolean;
}

const AuthCardBrandHeader: React.FC<AuthCardBrandHeaderProps> = ({
  title = "InstrumentLedger",
  subtitle,
  verified = false,
  verifying = false,
}) => {
  const logoRef = useRef<InteractiveSwallowHandle | null>(null);

  return (
    <div className="flex flex-col items-center text-center">
      <motion.div
        animate={verified ? { scale: [1, 1.04, 1] } : { scale: 1 }}
        transition={SPRING_SNAPPY}
        onMouseEnter={() => {
          if (!verified && !verifying) logoRef.current?.flap();
        }}
        onClick={() => {
          if (!verified && !verifying) logoRef.current?.flap();
        }}
        className={cn(
          "h-12 w-12 rounded-[14px] flex items-center justify-center transition-all duration-300",
          "bg-zinc-950 dark:bg-white text-white dark:text-zinc-950 shadow-[0_10px_24px_-8px_rgba(9,9,11,0.38)] dark:shadow-[0_10px_24px_-8px_rgba(255,255,255,0.22)]",
          verified && "ring-[3px] ring-[#2563eb]/20 dark:ring-[#60a5fa]/25"
        )}
      >
        <AnimatePresence mode="wait" initial={false}>
          {verified ? (
            <motion.span
              key="brand-verified"
              initial={{ scale: 0.72, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.72, opacity: 0 }}
              transition={SPRING_SNAPPY}
              className="flex items-center justify-center"
            >
              <Check className="h-5 w-5 stroke-[2.4]" />
            </motion.span>
          ) : verifying ? (
            <motion.span
              key="brand-verifying"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="flex items-center justify-center"
            >
              <Loader2 className="h-5 w-5 animate-spin" />
            </motion.span>
          ) : (
            <motion.span
              key="brand-mark"
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="flex items-center justify-center"
            >
              <InteractiveSwallowLogo
                ref={logoRef}
                disableSelfHover
                className="h-6 w-6 text-white dark:text-zinc-950"
              />
            </motion.span>
          )}
        </AnimatePresence>
      </motion.div>
      <h2 className="mt-3.5 text-[19px] font-bold tracking-tight text-zinc-950 dark:text-white leading-tight">
        {title}
      </h2>
      <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400 font-medium">
        {subtitle}
      </p>
    </div>
  );
};

interface AuthUnderlineTabItem<T extends string> {
  id: T;
  label: string;
}

interface AuthUnderlineTabsProps<T extends string> {
  tabs: ReadonlyArray<AuthUnderlineTabItem<T>>;
  activeId: T;
  layoutId: string;
  onChange?: (id: T) => void;
  className?: string;
}

function AuthUnderlineTabs<T extends string>({
  tabs,
  activeId,
  layoutId,
  onChange,
  className,
}: AuthUnderlineTabsProps<T>) {
  return (
    <div
      className={cn(
        "flex items-center gap-6 border-b border-zinc-200/85 dark:border-white/[0.09]",
        className
      )}
    >
      {tabs.map((tab) => {
        const active = tab.id === activeId;
        const interactive = Boolean(onChange) && tabs.length > 1;
        return (
          <button
            key={tab.id}
            type="button"
            disabled={!interactive && active}
            onClick={() => interactive && !active && onChange?.(tab.id)}
            className={cn(
              "relative pb-2.5 text-[13px] transition-colors select-none",
              active
                ? "font-semibold text-[#2563eb] dark:text-[#60a5fa]"
                : "font-medium text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200",
              interactive ? "cursor-pointer" : "cursor-default"
            )}
          >
            <span>{tab.label}</span>
            {active && (
              <motion.span
                layoutId={layoutId}
                transition={SPRING_SNAPPY}
                className="absolute inset-x-0 -bottom-px h-[2px] rounded-full bg-[#2563eb] dark:bg-[#60a5fa]"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}

interface AuthFullscreenLockShellProps {
  visible: boolean;
  zIndexClass: string;
  statusLabel: string;
  verified?: boolean;
  shaking?: boolean;
  clock?: string;
  dateLabel?: string;
  children: React.ReactNode;
}

const AuthFullscreenLockShell: React.FC<AuthFullscreenLockShellProps> = ({
  visible,
  zIndexClass,
  statusLabel,
  verified = false,
  shaking = false,
  clock,
  dateLabel,
  children,
}) => (
  <AnimatePresence>
    {visible && (
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.28, ease: EASE_PRECISION }}
        className={cn(
          "fixed inset-0 flex flex-col items-center justify-center px-6 pb-6 pt-[calc(1.5rem+var(--titlebar-h,0px))] select-none no-print overflow-hidden",
          "bg-[#eef2f8]/[0.92] dark:bg-[#09090d]/[0.94] backdrop-blur-2xl",
          zIndexClass
        )}
      >
        <div className="absolute inset-0 bg-precision-grid-light dark:bg-precision-grid opacity-70 pointer-events-none" />
        <div
          className="absolute inset-0 pointer-events-none dark:hidden"
          style={{
            background:
              "radial-gradient(ellipse 75% 60% at 50% 28%, rgba(255,255,255,0.92) 0%, rgba(219,234,254,0.42) 48%, rgba(226,232,240,0.65) 100%)",
          }}
        />
        <div
          className="absolute inset-0 pointer-events-none hidden dark:block"
          style={{
            background:
              "radial-gradient(ellipse 70% 56% at 50% 30%, rgba(37,99,235,0.18) 0%, rgba(56,189,248,0.06) 44%, rgba(9,9,13,0.95) 84%)",
          }}
        />

        {/* Minimal top status & clock capsule */}
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.05, duration: 0.3 }}
          className="absolute top-[calc(1.5rem+var(--titlebar-h,0px))] inset-x-0 flex justify-center pointer-events-none"
        >
          <div className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-white/80 dark:bg-white/[0.06] border border-zinc-200/85 dark:border-white/[0.1] shadow-hairline text-[11.5px] text-zinc-600 dark:text-zinc-300 backdrop-blur-md">
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full transition-colors duration-300",
                verified
                  ? "bg-[#2563eb] dark:bg-[#60a5fa] ring-2 ring-[#2563eb]/20 dark:ring-[#60a5fa]/25"
                  : "bg-[#2563eb] dark:bg-[#60a5fa]"
              )}
            />
            <span className="font-medium text-zinc-900 dark:text-zinc-100">
              {statusLabel}
            </span>
            {clock && (
              <>
                <span className="h-3 w-px bg-zinc-300/80 dark:bg-white/[0.14]" />
                <span className="font-mono tabular-nums font-medium text-zinc-700 dark:text-zinc-200">
                  {clock}
                </span>
              </>
            )}
            {dateLabel && (
              <span className="hidden sm:inline text-[11px] text-zinc-400 dark:text-zinc-500">
                {dateLabel}
              </span>
            )}
          </div>
        </motion.div>

        {/* Centered Frosted Card (reference-inspired clean elevated card) */}
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.97, y: 8 }}
          transition={{ duration: 0.28, ease: EASE_PRECISION }}
          className={cn(
            "relative z-10 w-full max-w-[416px] rounded-[24px] overflow-hidden",
            "bg-white/[0.94] dark:bg-[#131319]/[0.9] backdrop-blur-2xl",
            "border border-white/90 dark:border-white/[0.1]",
            "shadow-[0_28px_80px_-20px_rgba(15,23,42,0.18),0_2px_10px_rgba(15,23,42,0.04)] dark:shadow-[0_32px_90px_-18px_rgba(0,0,0,0.85)]",
            shaking && "animate-shake"
          )}
        >
          <div
            className={cn(
              "absolute top-0 inset-x-0 h-px bg-gradient-to-r from-transparent to-transparent transition-all duration-300",
              verified
                ? "via-[#2563eb]/65 dark:via-[#60a5fa]/65"
                : "via-[#2563eb]/40 dark:via-[#60a5fa]/45"
            )}
          />
          {children}
        </motion.div>
      </motion.div>
    )}
  </AnimatePresence>
);

export function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
}

/* ============================================================================
 * Shared Tactile N-Slot PIN Input
 * Ported damped-harmonic spring engine (OTP code merge -> green Verified pill)
 * ========================================================================== */

interface SpringState {
  x: number;
  v: number;
  t: number;
  k: number;
  c: number;
}

const createSpring = (x: number, k = 400, c = 30): SpringState => ({
  x,
  v: 0,
  t: x,
  k,
  c,
});

const stepSpring = (s: SpringState, dt: number) => {
  const a = -s.k * (s.x - s.t) - s.c * s.v;
  s.v += a * dt;
  s.x += s.v * dt;
};

const clampNum = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

interface PinSlotInputProps {
  length: number;
  value: string;
  onChange: (next: string) => void;
  onComplete?: (pin: string) => void;
  disabled?: boolean;
  hasError?: boolean;
  /** Triggers the OTP merge -> green pill verification success animation */
  verified?: boolean;
  verifiedLabel?: string;
  showDigits?: boolean;
  autoFocus?: boolean;
  focusNonce?: number;
  size?: "md" | "lg";
  inputRef?: React.MutableRefObject<HTMLInputElement | null>;
}

interface BoxSpringPack {
  y: SpringState;
  o: SpringState;
  a: SpringState;
}

const PinSlotInput: React.FC<PinSlotInputProps> = ({
  length,
  value,
  onChange,
  onComplete,
  disabled = false,
  hasError = false,
  verified = false,
  verifiedLabel = "已解锁",
  showDigits = false,
  autoFocus = false,
  focusNonce = 0,
  size = "lg",
  inputRef: externalRef,
}) => {
  const internalRef = useRef<HTMLInputElement | null>(null);
  const inputRef = externalRef ?? internalRef;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const boxRefs = useRef<Array<HTMLDivElement | null>>([]);
  const ringRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const activeFillRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const greenFillRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const glyphRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const caretRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const glowRef = useRef<HTMLDivElement | null>(null);
  const okRef = useRef<HTMLDivElement | null>(null);
  const checkPathRef = useRef<SVGPathElement | null>(null);

  const [focused, setFocused] = useState(false);

  // Physics state refs (updated at 60-120fps without React re-renders)
  const springsRef = useRef<BoxSpringPack[]>([]);
  const mergeSpringRef = useRef<SpringState>(createSpring(0, 260, 24));
  const greenSpringRef = useRef<SpringState>(createSpring(0, 220, 28));
  const prevValueRef = useRef<string>("");
  const propsRef = useRef({
    length,
    value,
    focused,
    disabled,
    hasError,
    verified,
    size,
  });
  propsRef.current = { length, value, focused, disabled, hasError, verified, size };

  // Ensure box spring array matches length
  if (springsRef.current.length !== length) {
    springsRef.current = Array.from({ length }, (_, idx) => {
      const hasChar = Boolean(value[idx]);
      return {
        y: createSpring(0, 520, 16),
        o: createSpring(hasChar ? 1 : 0, 400, 28),
        a: createSpring(0, 300, 26),
      };
    });
    prevValueRef.current = value;
  }

  // Trigger bouncy drop-in when new digits land, or fade out when cleared
  useEffect(() => {
    const prev = prevValueRef.current;
    const packs = springsRef.current;
    for (let i = 0; i < length; i++) {
      const pack = packs[i];
      if (!pack) continue;
      const c = value[i] || "";
      const p = prev[i] || "";
      if (c && c !== p) {
        pack.y.x = -14;
        pack.y.v = 0;
        pack.y.t = 0;
        pack.o.x = 0;
        pack.o.v = 0;
        pack.o.t = 1;
      } else if (!c) {
        pack.o.t = 0;
      }
    }
    prevValueRef.current = value;
  }, [value, length]);

  // Trigger subtle OTP merge -> refined porcelain-blue verification pill sequence
  useEffect(() => {
    if (!verified) {
      mergeSpringRef.current = createSpring(0, 320, 28);
      greenSpringRef.current = createSpring(0, 280, 30);
      return;
    }
    const tMerge = window.setTimeout(() => {
      mergeSpringRef.current.t = 1;
    }, 45);
    const tVerify = window.setTimeout(() => {
      greenSpringRef.current.t = 1;
    }, 170);
    return () => {
      window.clearTimeout(tMerge);
      window.clearTimeout(tVerify);
    };
  }, [verified]);

  useEffect(() => {
    if (!autoFocus || disabled || verified) return;
    const t = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(t);
  }, [autoFocus, disabled, verified, focusNonce, length, inputRef]);

  // 4-substep damped harmonic spring render loop (with synchronous initial layout before paint)
  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();
    let clock = 0;

    const applyDom = () => {
      const cur = propsRef.current;
      const N = cur.length;
      const val = cur.value;
      const packs = springsRef.current;
      const M = mergeSpringRef.current;
      const G = greenSpringRef.current;

      const container = containerRef.current;
      if (!container) return;

      const W = container.offsetWidth || (cur.size === "lg" ? 344 : 284);
      const gap0 = cur.size === "lg" ? 10 : 8;
      const maxBw = cur.size === "lg" ? 50 : 44;
      const baseRadius = cur.size === "lg" ? 12 : 10;
      const bw = Math.min(maxBw, (W - gap0 * (N - 1)) / N);

      const m = clampNum(M.x, 0, 1);
      const g = clampNum(G.x, 0, 1);
      const gap = gap0 * (1 - m);
      const total = bw * N + gap * (N - 1);
      const left0 = (W - total) / 2;
      const innerR = baseRadius * (1 - m);

      for (let i = 0; i < N; i++) {
        const b = packs[i];
        const el = boxRefs.current[i];
        if (!b || !el) continue;

        const left = left0 + i * (bw + gap);
        const overlap = i < N - 1 ? gap0 * m + (m > 0.01 ? 2.5 * m : 0) : 0;
        const width = bw + overlap;

        el.style.left = `${left.toFixed(2)}px`;
        el.style.width = `${width.toFixed(2)}px`;
        el.style.borderRadius =
          i === 0
            ? `${baseRadius}px ${innerR.toFixed(2)}px ${innerR.toFixed(2)}px ${baseRadius}px`
            : i === N - 1
              ? `${innerR.toFixed(2)}px ${baseRadius}px ${baseRadius}px ${innerR.toFixed(2)}px`
              : `${innerR.toFixed(2)}px`;

        // Fade individual slot inset hairline border completely to 0 as boxes fuse (zero vertical seam lines)
        const ringEl = ringRefs.current[i];
        if (ringEl) {
          const ringOpacity = clampNum(1 - Math.max(m * 1.45, g * 1.6), 0, 1);
          ringEl.style.opacity = ringOpacity.toFixed(3);
        }

        const a = clampNum(b.a.x, 0, 1);
        const activeFill = activeFillRefs.current[i];
        if (activeFill) {
          activeFill.style.opacity = g > 0.01 ? "0" : a.toFixed(3);
        }

        const greenFill = greenFillRefs.current[i];
        if (greenFill) {
          greenFill.style.opacity = g.toFixed(3);
        }

        const glyph = glyphRefs.current[i];
        if (glyph) {
          const o = clampNum(b.o.x, 0, 1) * clampNum(1 - g * 1.55, 0, 1);
          glyph.style.opacity = o.toFixed(3);
          glyph.style.transform = `translateY(${b.y.x.toFixed(2)}px)`;
        }

        const caret = caretRefs.current[i];
        if (caret) {
          const showCaret =
            a > 0.5 &&
            !val[i] &&
            !cur.verified &&
            !cur.hasError &&
            (clock * 1.8) % 2 < 1.2;
          caret.style.opacity = showCaret ? "1" : "0";
        }
      }

      const glow = glowRef.current;
      if (glow) {
        glow.style.left = `${left0.toFixed(2)}px`;
        glow.style.width = `${total.toFixed(2)}px`;
        glow.style.borderRadius = `${baseRadius}px`;
        glow.style.opacity = g.toFixed(3);
      }

      const ok = okRef.current;
      if (ok) {
        const okOpacity = clampNum(g * 1.6 - 0.5, 0, 1);
        ok.style.opacity = okOpacity.toFixed(3);
        ok.style.transform = `translateY(${((1 - g) * 8).toFixed(2)}px)`;
      }

      const checkPath = checkPathRef.current;
      if (checkPath) {
        const drawProgress = clampNum((g - 0.34) / 0.62, 0, 1);
        checkPath.style.strokeDashoffset = `${(24 * (1 - drawProgress)).toFixed(2)}`;
      }
    };

    // Position all boxes immediately on mount
    applyDom();

    const frame = (now: number) => {
      const rawDt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      clock += rawDt;

      const cur = propsRef.current;
      const N = cur.length;
      const val = cur.value;
      const activeIdx = Math.min(val.length, N - 1);
      const packs = springsRef.current;
      const M = mergeSpringRef.current;
      const G = greenSpringRef.current;

      const subDt = rawDt / 4;
      for (let sub = 0; sub < 4; sub++) {
        for (let i = 0; i < N; i++) {
          const b = packs[i];
          if (!b) continue;
          b.a.t =
            cur.focused &&
            !cur.disabled &&
            !cur.verified &&
            !cur.hasError &&
            val.length < N &&
            i === activeIdx
              ? 1
              : 0;
          stepSpring(b.y, subDt);
          stepSpring(b.o, subDt);
          stepSpring(b.a, subDt);
        }
        stepSpring(M, subDt);
        stepSpring(G, subDt);
      }

      applyDom();
      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (disabled || verified) return;
    const digits = e.target.value.replace(/\D/g, "").slice(0, length);
    onChange(digits);
    if (digits.length === length && onComplete) {
      onComplete(digits);
    }
  };

  const slots = useMemo(() => Array.from({ length }, (_, idx) => idx), [length]);
  const activeIdx = Math.min(value.length, length - 1);
  const boxHeightCls = size === "lg" ? "h-[52px]" : "h-[44px]";

  return (
    <motion.div
      ref={containerRef}
      animate={hasError ? { x: [0, -7, 7, -5, 5, -2, 0] } : { x: 0 }}
      transition={{ duration: 0.36, ease: EASE_PRECISION }}
      className={cn(
        "relative w-full mx-auto cursor-text select-none",
        boxHeightCls
      )}
      onClick={() => {
        if (!disabled && !verified) inputRef.current?.focus();
      }}
    >
      <input
        ref={inputRef}
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="one-time-code"
        value={value}
        disabled={disabled || verified}
        onChange={handleChange}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        aria-label={`输入 ${length} 位数字 PIN 码`}
        className="absolute inset-0 w-full h-full opacity-0 caret-transparent text-transparent select-none cursor-text z-20"
      />

      {/* Seamless unified porcelain-blue verification pill once merged */}
      <div
        ref={glowRef}
        aria-hidden="true"
        style={{ opacity: 0 }}
        className={cn(
          "pointer-events-none absolute top-0 z-[5] bg-[#eff6ff] dark:bg-[#172554]/55 ring-1 ring-inset ring-[#2563eb]/28 dark:ring-[#60a5fa]/35 shadow-[0_6px_20px_-10px_rgba(37,99,235,0.28)] dark:shadow-[0_8px_24px_-10px_rgba(37,99,235,0.45)]",
          boxHeightCls
        )}
      />

      {slots.map((idx) => {
        const char = value[idx] || "";
        const filled = char !== "";
        const isCurrent =
          focused && !disabled && !verified && !hasError && idx === activeIdx && value.length < length;

        return (
          <div
            key={idx}
            ref={(el) => {
              boxRefs.current[idx] = el;
            }}
            className={cn(
              "absolute top-0 flex items-center justify-center font-mono overflow-hidden will-change-[transform,width,left]",
              boxHeightCls,
              size === "lg" ? "text-xl" : "text-base",
              hasError
                ? "bg-rose-50 dark:bg-[#2a151c]"
                : isCurrent
                  ? "bg-white dark:bg-[#1a1d28] shadow-[0_2px_10px_-3px_rgba(37,99,235,0.22)]"
                  : filled
                    ? "bg-white dark:bg-[#1b1c24]"
                    : "bg-white/85 dark:bg-white/[0.03]",
              disabled && !verified && "opacity-60"
            )}
          >
            {/* Inset hairline border overlay (fades cleanly to 0 on merge -> zero vertical seams) */}
            <span
              ref={(el) => {
                ringRefs.current[idx] = el;
              }}
              aria-hidden="true"
              className={cn(
                "pointer-events-none absolute inset-0 rounded-[inherit] ring-1 ring-inset transition-colors duration-150",
                hasError
                  ? "ring-rose-500/80"
                  : isCurrent
                    ? "ring-[1.5px] ring-[#2563eb] dark:ring-[#60a5fa]"
                    : filled
                      ? "ring-zinc-300/95 dark:ring-white/[0.18]"
                      : "ring-zinc-200/95 dark:ring-white/[0.11]"
              )}
            />

            {/* Active slot soft tint layer */}
            <span
              ref={(el) => {
                activeFillRefs.current[idx] = el;
              }}
              aria-hidden="true"
              style={{ opacity: 0 }}
              className="pointer-events-none absolute inset-0 rounded-[inherit] bg-[#2563eb]/[0.035] dark:bg-[#60a5fa]/[0.08]"
            />

            {/* Verification success subtle blue-porcelain fill layer */}
            <span
              ref={(el) => {
                greenFillRefs.current[idx] = el;
              }}
              aria-hidden="true"
              style={{ opacity: 0 }}
              className="pointer-events-none absolute inset-0 rounded-[inherit] bg-[#eff6ff] dark:bg-[#172554]/55"
            />

            {/* Bouncy digit / masked dot */}
            <span
              ref={(el) => {
                glyphRefs.current[idx] = el;
              }}
              style={{ opacity: filled ? 1 : 0 }}
              className="relative z-10 flex items-center justify-center will-change-[transform,opacity]"
            >
              {filled ? (
                showDigits ? (
                  <span className="font-semibold text-zinc-950 dark:text-white tabular-nums">
                    {char}
                  </span>
                ) : (
                  <span
                    className={cn(
                      "rounded-full bg-zinc-900 dark:bg-white",
                      size === "lg" ? "h-2.5 w-2.5" : "h-2 w-2"
                    )}
                  />
                )
              ) : null}
            </span>

            {/* Crisp blinking caret (strictly empty active slot, instant off once typed) */}
            <span
              ref={(el) => {
                caretRefs.current[idx] = el;
              }}
              aria-hidden="true"
              style={{ opacity: 0 }}
              className={cn(
                "pointer-events-none absolute z-10 w-[2px] rounded-full bg-[#2563eb] dark:bg-[#60a5fa]",
                size === "lg" ? "h-5" : "h-4"
              )}
            />
          </div>
        );
      })}

      {/* Fused restrained porcelain-blue verification overlay */}
      <div
        ref={okRef}
        aria-live="polite"
        style={{ opacity: 0 }}
        className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-2 font-medium tracking-tight text-[#1e3a8a] dark:text-[#dbeafe] will-change-[transform,opacity]"
      >
        <span
          className={cn(
            "flex items-center justify-center rounded-full bg-[#2563eb]/12 dark:bg-[#60a5fa]/20 text-[#2563eb] dark:text-[#93c5fd]",
            size === "lg" ? "h-5 w-5" : "h-4 w-4"
          )}
        >
          <svg
            viewBox="0 0 24 24"
            className={size === "lg" ? "h-3.5 w-3.5" : "h-3 w-3"}
            fill="none"
            stroke="currentColor"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path
              ref={checkPathRef}
              d="M5 12.5l4.5 4.5L19 7.5"
              strokeDasharray="24"
              strokeDashoffset="24"
            />
          </svg>
        </span>
        <span className={size === "lg" ? "text-[13.5px]" : "text-xs"}>
          {verifiedLabel}
        </span>
      </div>
    </motion.div>
  );
};

/* ============================================================================
 * 1. Admin Login Modal (with Persistent Session Toggle)
 * ========================================================================== */

interface AdminLoginModalProps {
  open: boolean;
  defaultUsername: string;
  defaultKeepSession?: boolean;
  defaultSessionDays?: number;
  /** Whether a TOTP authenticator is bound on this device */
  totpEnabled?: boolean;
  /** RFC3339 timestamp while login attempts are temporarily locked */
  authLockedUntil?: string | null;
  onClose: () => void;
  onSuccess: (
    status: AuthStatus,
    keepSession: boolean,
    sessionDays: number,
    reason?: "login" | "reset"
  ) => void;
}

type AdminLoginMode = "password" | "totp" | "reset";

function computeRemainingSeconds(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 0;
  return Math.max(0, Math.ceil((ts - Date.now()) / 1000));
}

function formatCountdown(totalSecs: number): string {
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

const LOGIN_FIELD_CLASS =
  "precision-field w-full px-3.5 py-2.5 text-sm rounded-xl border border-zinc-200/95 dark:border-white/[0.1] bg-zinc-50/60 hover:bg-white dark:bg-white/[0.03] text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 focus:bg-white dark:focus:bg-white/[0.05]";

export const AdminLoginModal: React.FC<AdminLoginModalProps> = ({
  open,
  defaultUsername,
  defaultKeepSession = true,
  defaultSessionDays = 7,
  totpEnabled = false,
  authLockedUntil = null,
  onClose,
  onSuccess,
}) => {
  const { t } = useI18n();
  const sessionDays = defaultSessionDays > 0 ? defaultSessionDays : 7;
  const [mode, setMode] = useState<AdminLoginMode>(totpEnabled ? "totp" : "password");
  const [username, setUsername] = useState(defaultUsername || "");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [totpVerified, setTotpVerified] = useState(false);
  const [resetCode, setResetCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [remember, setRemember] = useState(defaultKeepSession);
  const [showPwd, setShowPwd] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [lockedUntilIso, setLockedUntilIso] = useState<string | null>(authLockedUntil);
  const [lockRemainingSec, setLockRemainingSec] = useState<number>(() =>
    computeRemainingSeconds(authLockedUntil)
  );
  const inputRef = useRef<HTMLInputElement | null>(null);
  const totpInputRef = useRef<HTMLInputElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const isLockedOut = lockRemainingSec > 0;
  const totpRemainingSec = useTotpRemainingSeconds(
    open && (mode === "totp" || mode === "reset")
  );
  const totpUrgent = totpRemainingSec <= 5;

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setLockedUntilIso(authLockedUntil);
    setLockRemainingSec(computeRemainingSeconds(authLockedUntil));
  }, [authLockedUntil]);

  useEffect(() => {
    if (!open || !lockedUntilIso) {
      setLockRemainingSec(0);
      return;
    }
    const tick = () => {
      const rem = computeRemainingSeconds(lockedUntilIso);
      setLockRemainingSec(rem);
      if (rem <= 0) {
        setLockedUntilIso(null);
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [open, lockedUntilIso]);

  const syncLockoutFromBackend = () => {
    api
      .getAuthStatus()
      .then((st) => {
        setLockedUntilIso(st.authLockedUntil);
        setLockRemainingSec(computeRemainingSeconds(st.authLockedUntil));
      })
      .catch(() => {});
  };

  useEffect(() => {
    if (open) {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      const initialMode: AdminLoginMode = totpEnabled ? "totp" : "password";
      setMode(initialMode);
      setUsername(defaultUsername || "");
      setPassword("");
      setTotpCode("");
      setTotpVerified(false);
      setResetCode("");
      setNewPassword("");
      setConfirmPassword("");
      setRemember(defaultKeepSession);
      setError("");
      setLoading(false);
      syncLockoutFromBackend();
      window.setTimeout(() => {
        if (initialMode === "totp") totpInputRef.current?.focus();
        else inputRef.current?.focus();
      }, 80);
    }
  }, [open, defaultUsername, defaultKeepSession, totpEnabled]);

  const switchMode = (next: AdminLoginMode) => {
    if (loading || totpVerified) return;
    setMode(next);
    setError("");
    setPassword("");
    setTotpCode("");
    setResetCode("");
    setNewPassword("");
    setConfirmPassword("");
    if (next === "password") window.setTimeout(() => inputRef.current?.focus(), 80);
    if (next === "totp") window.setTimeout(() => totpInputRef.current?.focus(), 80);
  };

  const submitTotp = async (code: string) => {
    if (loading || totpVerified || isLockedOut) return;
    setError("");
    setLoading(true);
    try {
      const status = await api.adminLoginTotp(username, code, remember, sessionDays);
      setLoading(false);
      setTotpVerified(true);
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        setTotpVerified(false);
        onSuccess(status, remember, sessionDays, "login");
        onClose();
      }, 600);
    } catch (err) {
      setError(String(err));
      setTotpCode("");
      setLoading(false);
      syncLockoutFromBackend();
      window.setTimeout(() => totpInputRef.current?.focus(), 60);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLockedOut || totpVerified) return;
    if (mode === "totp") {
      if (totpCode.length === 6) await submitTotp(totpCode);
      return;
    }
    setError("");
    if (mode === "reset") {
      if (newPassword.length < 6) {
        setError(t("新密码长度不能少于 6 位", "New password must be at least 6 characters"));
        return;
      }
      if (newPassword !== confirmPassword) {
        setError(t("两次输入的新密码不一致", "Passwords do not match"));
        return;
      }
    }
    setLoading(true);
    try {
      if (mode === "reset") {
        const status = await api.resetPasswordWithFactor(username, resetCode, newPassword);
        onSuccess(status, defaultKeepSession, sessionDays, "reset");
      } else {
        const status = await api.adminLogin(username, password, remember, sessionDays);
        onSuccess(status, remember, sessionDays, "login");
      }
      onClose();
    } catch (err) {
      setError(String(err));
      syncLockoutFromBackend();
    } finally {
      setLoading(false);
    }
  };

  const subtitle =
    mode === "reset"
      ? t("重置管理员密码", "Reset Admin Password")
      : t("管理员管理后台", "Admin Console Sign In");

  const loginTabs: ReadonlyArray<AuthUnderlineTabItem<"totp" | "password">> = totpEnabled
    ? [
        { id: "totp", label: t("令牌动态码", "Authenticator") },
        { id: "password", label: t("账号密码登录", "Password") },
      ]
    : [{ id: "password", label: t("账号密码登录", "Password") }];

  return (
    <ModalShell
      open={open}
      onClose={() => {
        if (!totpVerified) onClose();
      }}
      closeOnEsc={!totpVerified}
      backdropClassName="bg-slate-900/40 dark:bg-black/72 backdrop-blur-md"
      panelClassName="w-full max-w-[420px] !rounded-[24px] !bg-white/[0.96] dark:!bg-[#131319]/[0.94] backdrop-blur-2xl !border-zinc-200/80 dark:!border-white/[0.1] shadow-[0_28px_80px_-18px_rgba(15,23,42,0.22)] dark:shadow-[0_32px_90px_-18px_rgba(0,0,0,0.85)]"
    >
      {/* Subtle top-right close action */}
      <button
        type="button"
        onClick={() => {
          if (!totpVerified) onClose();
        }}
        aria-label={t("关闭", "Close")}
        className="btn-tactile absolute right-4 top-4 z-20 p-1.5 rounded-xl text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100/90 dark:hover:bg-white/[0.07] transition-colors"
      >
        <X className="h-4 w-4" />
      </button>

      <div className="px-8 pt-8 pb-7">
        <AuthCardBrandHeader
          subtitle={subtitle}
          verified={totpVerified}
          verifying={loading && mode === "totp"}
        />

        {mode === "reset" ? (
          <div className="mt-6 pb-2.5 border-b border-zinc-200/85 dark:border-white/[0.09] flex items-center justify-between">
            <button
              type="button"
              onClick={() => switchMode(totpEnabled ? "totp" : "password")}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{t("返回登录", "Back to sign in")}</span>
            </button>
            <span
              className={cn(
                "text-xs font-mono tabular-nums font-medium transition-colors",
                totpUrgent
                  ? "text-amber-600 dark:text-amber-400"
                  : "text-[#2563eb] dark:text-[#60a5fa]"
              )}
            >
              {t(`${totpRemainingSec}s 后刷新`, `${totpRemainingSec}s`)}
            </span>
          </div>
        ) : (
          <AuthUnderlineTabs
            tabs={loginTabs}
            activeId={mode}
            layoutId="admin-login-underline-tab"
            onChange={(next) => switchMode(next)}
            className="mt-6"
          />
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {mode === "totp" && (
            <div className="space-y-3.5">
              {!defaultUsername && (
                <div>
                  <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-1.5">
                    {t("管理员账号", "Username")}
                  </label>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={t("请输入管理员账号", "Enter admin username")}
                    className={LOGIN_FIELD_CLASS}
                  />
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-2.5">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    {t("请输入动态码", "Enter authenticator code")}
                  </label>
                  <span
                    className={cn(
                      "text-xs font-mono tabular-nums font-medium transition-colors",
                      totpUrgent
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-[#2563eb] dark:text-[#60a5fa]"
                    )}
                  >
                    {t(`${totpRemainingSec}s 后刷新`, `Refreshes in ${totpRemainingSec}s`)}
                  </span>
                </div>
                <PinSlotInput
                  length={6}
                  value={totpCode}
                  onChange={(next) => {
                    setTotpCode(next);
                    setError("");
                  }}
                  onComplete={(code) => void submitTotp(code)}
                  disabled={loading || isLockedOut}
                  verified={totpVerified}
                  verifiedLabel={t("已验证", "Verified")}
                  hasError={Boolean(error) && !isLockedOut}
                  showDigits
                  autoFocus={open && mode === "totp" && !isLockedOut}
                  size="lg"
                  inputRef={totpInputRef}
                />
              </div>

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <div className="inline-flex items-center gap-1.5">
                  <PrecisionCheckbox
                    checked={remember}
                    onChange={setRemember}
                    label={
                      <span className="text-xs text-zinc-600 dark:text-zinc-300">
                        {t(`${sessionDays} 天内保持登录`, `Keep signed in (${sessionDays}d)`)}
                      </span>
                    }
                  />
                  <InfoTip
                    content={t(
                      `勾选后 ${sessionDays} 天内重启软件无需重输凭证，到期自动恢复只读；可随时在侧边栏退出。`,
                      `Stay signed in across restarts for ${sessionDays} days. You can sign out anytime from the sidebar.`
                    )}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => switchMode("reset")}
                  className="text-xs font-medium text-zinc-400 hover:text-[#2563eb] dark:hover:text-[#60a5fa] transition-colors shrink-0"
                >
                  {t("忘记密码？", "Reset password")}
                </button>
              </div>
            </div>
          )}

          {mode === "password" && (
            <div className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-1.5">
                  {t("管理员账号", "Username")}
                </label>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={t("请输入管理员账号", "Enter admin username")}
                  className={LOGIN_FIELD_CLASS}
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                    {t("登录密码", "Password")}
                  </label>
                  {totpEnabled && (
                    <button
                      type="button"
                      onClick={() => switchMode("reset")}
                      className="text-[11.5px] font-medium text-zinc-400 hover:text-[#2563eb] dark:hover:text-[#60a5fa] transition-colors"
                    >
                      {t("忘记密码？", "Forgot password?")}
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    ref={inputRef}
                    type={showPwd ? "text" : "password"}
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t("请输入密码", "Enter password")}
                    className={cn(LOGIN_FIELD_CLASS, "pr-10")}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 transition"
                  >
                    {showPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-2 pt-0.5">
                <PrecisionCheckbox
                  checked={remember}
                  onChange={setRemember}
                  label={
                    <span className="text-xs text-zinc-600 dark:text-zinc-300">
                      {t(`${sessionDays} 天内保持登录`, `Keep signed in for ${sessionDays} days`)}
                    </span>
                  }
                />
                <InfoTip
                  content={t(
                    `勾选后 ${sessionDays} 天内重启软件无需重输密码，到期自动恢复只读；可随时在侧边栏退出。`,
                    `Stay signed in across restarts for ${sessionDays} days. You can sign out anytime from the sidebar.`
                  )}
                />
              </div>
            </div>
          )}

          {mode === "reset" && (
            <div className="space-y-3.5">
              <p className="text-[11.5px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                {t(
                  "输入验证器 App 中的 6 位动态码，或绑定时保存的一次性恢复码（如 ABCD-EFGH），验证通过后即可设置新密码。",
                  "Enter the 6-digit authenticator code or a one-time recovery code (e.g. ABCD-EFGH) to set a new password."
                )}
              </p>
              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-1.5">
                  {t("管理员账号", "Username")}
                </label>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={t("请输入管理员账号", "Enter admin username")}
                  className={LOGIN_FIELD_CLASS}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-1.5">
                  {t("动态码或恢复码", "Code or recovery code")}
                </label>
                <input
                  type="text"
                  required
                  autoComplete="one-time-code"
                  value={resetCode}
                  onChange={(e) => setResetCode(e.target.value)}
                  placeholder={t("123456 或 ABCD-EFGH", "123456 or ABCD-EFGH")}
                  className={cn(LOGIN_FIELD_CLASS, "font-mono tracking-wider")}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-1.5">
                  {t("新密码", "New password")}
                </label>
                <div className="relative">
                  <input
                    type={showPwd ? "text" : "password"}
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder={t("至少 6 位", "At least 6 characters")}
                    className={cn(LOGIN_FIELD_CLASS, "pr-10")}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 transition"
                  >
                    {showPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-1.5">
                  {t("确认新密码", "Confirm new password")}
                </label>
                <input
                  type={showPwd ? "text" : "password"}
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder={t("再次输入新密码", "Re-enter new password")}
                  className={LOGIN_FIELD_CLASS}
                />
              </div>
            </div>
          )}

          <AnimatePresence>
            {isLockedOut && (
              <motion.div
                initial={{ opacity: 0, y: -4, height: 0 }}
                animate={{ opacity: 1, y: 0, height: "auto" }}
                exit={{ opacity: 0, y: -4, height: 0 }}
                transition={SPRING_SNAPPY}
                className="overflow-hidden"
              >
                <div className="flex items-center justify-between gap-2 text-xs text-amber-700 dark:text-amber-300 bg-amber-500/[0.08] border border-amber-500/20 rounded-xl px-3.5 py-2.5">
                  <span className="inline-flex items-center gap-1.5">
                    <Lock className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      {t("连续验证失败过多，已临时锁定", "Too many failed attempts; locked")}
                    </span>
                  </span>
                  <span className="font-mono font-semibold tabular-nums shrink-0">
                    {formatCountdown(lockRemainingSec)}
                  </span>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {error && !isLockedOut && (
              <motion.div
                initial={{ opacity: 0, y: -4, height: 0 }}
                animate={{ opacity: 1, y: 0, height: "auto" }}
                exit={{ opacity: 0, y: -4, height: 0 }}
                transition={SPRING_SNAPPY}
                className="overflow-hidden"
              >
                <div className="text-xs text-rose-600 dark:text-rose-400 bg-rose-500/[0.08] border border-rose-500/20 rounded-xl px-3.5 py-2.5 text-center">
                  {error}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {mode !== "totp" && (
            <motion.button
              type="submit"
              disabled={loading || isLockedOut}
              whileTap={loading || isLockedOut ? undefined : TAP_SCALE}
              transition={SPRING_SNAPPY}
              className="btn-sheen w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-50 text-white text-xs font-semibold shadow-[0_10px_24px_-10px_rgba(37,99,235,0.65)] transition-colors"
            >
              {loading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <KeyRound className="h-3.5 w-3.5" />
              )}
              <span>
                {mode === "reset"
                  ? loading
                    ? t("重置中...", "Resetting...")
                    : t("重置密码并登录", "Reset & Sign In")
                  : loading
                    ? t("登录中...", "Signing in...")
                    : t("登录管理后台", "Sign In")}
              </span>
            </motion.button>
          )}

          {/* Subtle centered footer caption matching reference layout */}
          {mode !== "reset" && (
            <div className="pt-2 text-center space-y-0.5 text-[11px] leading-relaxed text-zinc-400 dark:text-zinc-500">
              {mode === "totp" ? (
                <>
                  <p>
                    {t(
                      `该通道仅绑定本机管理员账号${username ? `（${username}）` : ""}`,
                      `Bound to local admin account${username ? ` (${username})` : ""}`
                    )}
                  </p>
                  <p>{t("输入 6 位动态码后自动验证进入", "Automatically verifies once 6 digits are entered")}</p>
                </>
              ) : (
                <p>
                  {t(
                    "管理员模式支持编辑台账、导入导出与系统安全配置",
                    "Admin mode unlocks editing, import/export, and security settings"
                  )}
                </p>
              )}
            </div>
          )}
        </form>
      </div>
    </ModalShell>
  );
};

/* ============================================================================
 * 2. App Lock Setup / Change PIN Modal (4-6 Digit Independent PIN)
 * ========================================================================== */

interface AppLockSetupModalProps {
  open: boolean;
  mode: "enable" | "change";
  lockAfterSave?: boolean;
  initialPinLength?: number;
  initialAutoLockMinutes?: number;
  initialLockOnHide?: boolean;
  initialLockOnStartup?: boolean;
  onClose: () => void;
  onConfigured: (status: AuthStatus, lockedNow: boolean) => void;
}

export const AppLockSetupModal: React.FC<AppLockSetupModalProps> = ({
  open,
  mode,
  lockAfterSave = false,
  initialPinLength = 4,
  initialAutoLockMinutes = 0,
  initialLockOnHide = false,
  initialLockOnStartup = false,
  onClose,
  onConfigured,
}) => {
  const mac = useMemo(() => isMacPlatform(), []);
  const [pinLength, setPinLength] = useState<4 | 5 | 6>(
    initialPinLength === 5 || initialPinLength === 6 ? initialPinLength : 4
  );
  const [pin, setPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [showDigits, setShowDigits] = useState(false);
  const [autoLockMinutes, setAutoLockMinutes] = useState(initialAutoLockMinutes);
  const [lockOnHide, setLockOnHide] = useState(initialLockOnHide);
  const [lockOnStartup, setLockOnStartup] = useState(initialLockOnStartup);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const pinInputRef = useRef<HTMLInputElement | null>(null);
  const confirmInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setPinLength(
      initialPinLength === 5 || initialPinLength === 6 ? initialPinLength : 4
    );
    setPin("");
    setConfirmPin("");
    setShowDigits(false);
    setAutoLockMinutes(initialAutoLockMinutes);
    setLockOnHide(initialLockOnHide);
    setLockOnStartup(initialLockOnStartup);
    setError("");
    setSaving(false);
  }, [
    open,
    initialPinLength,
    initialAutoLockMinutes,
    initialLockOnHide,
    initialLockOnStartup,
  ]);

  const handleChangeLength = (nextLen: 4 | 5 | 6) => {
    setPinLength(nextLen);
    setPin("");
    setConfirmPin("");
    setError("");
    setTimeout(() => pinInputRef.current?.focus(), 40);
  };

  const pinsMatch = pin.length === pinLength && confirmPin.length === pinLength && pin === confirmPin;
  const pinsMismatch = confirmPin.length === pinLength && pin !== confirmPin;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pin.length !== pinLength) {
      setError(`请输入完整的 ${pinLength} 位数字 PIN 码`);
      return;
    }
    if (pin !== confirmPin) {
      setError("两次输入的 PIN 码不一致，请核对");
      setConfirmPin("");
      setTimeout(() => confirmInputRef.current?.focus(), 40);
      return;
    }

    setSaving(true);
    setError("");
    try {
      let status = await api.configureAppLock(
        pin,
        mode === "enable"
          ? { autoLockMinutes, lockOnHide, lockOnStartup }
          : undefined
      );
      let lockedNow = false;
      if (mode === "enable" && lockAfterSave) {
        status = await api.lockApp();
        lockedNow = true;
      }
      onConfigured(status, lockedNow);
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      closeOnEsc
      zIndexClass="z-[70]"
      panelClassName="w-full max-w-md flex flex-col"
    >
            {/* Header */}
            <div className="shrink-0 px-6 py-4 border-b border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/55 dark:bg-white/[0.015] flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="h-8 w-8 rounded-xl bg-indigo-500/10 border border-indigo-500/20 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                  <Lock className="h-4 w-4" />
                </div>
                <div className="flex items-center gap-1.5">
                  <h2 className="text-sm font-semibold text-zinc-950 dark:text-white tracking-tight">
                    {mode === "change" ? "修改 PIN 码" : "开启应用锁"}
                  </h2>
                  <InfoTip content="独立于管理员密码，输完位数自动解锁；忘记时可用管理员密码解锁或重设。" />
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="btn-tactile p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.07]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="flex-1 min-h-0 overflow-y-auto p-6 space-y-5">
              {/* PIN Length Selector */}
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  PIN 码位数
                </span>
                <div className="inline-flex items-center p-0.5 rounded-lg bg-zinc-100 dark:bg-white/[0.05] border border-zinc-200/80 dark:border-white/[0.08]">
                  {([4, 5, 6] as const).map((len) => {
                    const active = pinLength === len;
                    return (
                      <motion.button
                        key={len}
                        type="button"
                        whileTap={TAP_SCALE_SUBTLE}
                        onClick={() => handleChangeLength(len)}
                        className={cn(
                          "relative px-2.5 py-1 rounded-md text-xs font-medium transition-colors",
                          active
                            ? "text-zinc-950 dark:text-white"
                            : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200"
                        )}
                      >
                        {active && (
                          <motion.span
                            layoutId="pin-len-pill"
                            transition={SPRING_SNAPPY}
                            className="absolute inset-0 rounded-md bg-white dark:bg-white/[0.12] shadow-tactile"
                          />
                        )}
                        <span className="relative z-10">{len} 位</span>
                      </motion.button>
                    );
                  })}
                </div>
              </div>

              {/* Step 1: Enter PIN */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    输入 {pinLength} 位 PIN 码
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowDigits((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 transition"
                  >
                    {showDigits ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    <span>{showDigits ? "隐藏" : "显示"}</span>
                  </button>
                </div>
                <PinSlotInput
                  length={pinLength}
                  value={pin}
                  onChange={(next) => {
                    setPin(next);
                    setError("");
                  }}
                  onComplete={() => {
                    setTimeout(() => confirmInputRef.current?.focus(), 60);
                  }}
                  showDigits={showDigits}
                  autoFocus={open}
                  size="md"
                  inputRef={pinInputRef}
                />
              </div>

              {/* Step 2: Confirm PIN */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    确认 PIN 码
                  </label>
                  {pinsMatch && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                      <Check className="h-3 w-3" />
                      一致
                    </span>
                  )}
                  {pinsMismatch && (
                    <span className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                      两次输入不一致
                    </span>
                  )}
                </div>
                <PinSlotInput
                  length={pinLength}
                  value={confirmPin}
                  onChange={(next) => {
                    setConfirmPin(next);
                    setError("");
                  }}
                  hasError={pinsMismatch}
                  showDigits={showDigits}
                  size="md"
                  inputRef={confirmInputRef}
                />
              </div>

              {/* Trigger Timings (shown when enabling) */}
              {mode === "enable" && (
                <div className="p-3.5 rounded-xl bg-zinc-50/80 dark:bg-white/[0.025] border border-zinc-200/80 dark:border-white/[0.07] space-y-3">
                  <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-zinc-700 dark:text-zinc-200">
                    <span>触发时机</span>
                    <InfoTip content="后续可随时在「设置 → 应用锁」调整" />
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-zinc-600 dark:text-zinc-400">
                      无操作自动锁定
                    </span>
                    <PrecisionSelect
                      value={autoLockMinutes}
                      onChange={setAutoLockMinutes}
                      align="right"
                      className="min-w-[100px]"
                      options={[
                        { value: 0, label: "关闭" },
                        { value: 5, label: "5 分钟" },
                        { value: 10, label: "10 分钟" },
                        { value: 15, label: "15 分钟" },
                        { value: 30, label: "30 分钟" },
                      ]}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 select-none">
                    <span className="text-xs text-zinc-600 dark:text-zinc-400">
                      隐藏到{mac ? "菜单栏" : "托盘"}时锁定
                    </span>
                    <PrecisionSwitch
                      checked={lockOnHide}
                      onChange={setLockOnHide}
                      size="sm"
                      ariaLabel="隐藏时锁定"
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 select-none">
                    <span className="text-xs text-zinc-600 dark:text-zinc-400">
                      启动程序时锁定
                    </span>
                    <PrecisionSwitch
                      checked={lockOnStartup}
                      onChange={setLockOnStartup}
                      size="sm"
                      ariaLabel="启动程序时锁定"
                    />
                  </div>
                </div>
              )}

              {error && (
                <div className="text-xs text-rose-600 dark:text-rose-400 bg-rose-500/[0.08] border border-rose-500/20 rounded-xl px-3.5 py-2.5">
                  {error}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <motion.button
                  type="button"
                  whileTap={TAP_SCALE}
                  transition={SPRING_SNAPPY}
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl border border-zinc-200/95 dark:border-white/[0.1] bg-white dark:bg-white/[0.03] shadow-tactile text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-white/[0.05] transition-colors"
                >
                  取消
                </motion.button>
                <motion.button
                  type="submit"
                  disabled={saving || !pinsMatch}
                  whileTap={saving || !pinsMatch ? undefined : TAP_SCALE}
                  transition={SPRING_SNAPPY}
                  className="btn-sheen inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-white dark:hover:bg-zinc-200 disabled:opacity-45 text-white dark:text-zinc-950 text-xs font-semibold shadow-tactile-primary transition-colors"
                >
                  <Lock className="h-3.5 w-3.5" />
                  <span>
                    {saving
                      ? "保存中..."
                      : mode === "change"
                        ? "确定"
                        : lockAfterSave
                          ? "确定并锁定"
                          : "确定"}
                  </span>
                </motion.button>
              </div>
            </form>
    </ModalShell>
  );
};

/* ============================================================================
 * 3. Redesigned Adaptive Light & Dark App Lock Overlay (Auto-Unlock PIN + Admin Recovery)
 * ========================================================================== */

interface AppLockOverlayProps {
  locked: boolean;
  username: string;
  pinLength: number;
  focusNonce?: number;
  onUnlocked: (status: AuthStatus, resetApplied?: boolean) => void;
}

type RecoveryAction = "unlock_only" | "reset_pin" | "disable_lock";

export const AppLockOverlay: React.FC<AppLockOverlayProps> = ({
  locked,
  username,
  pinLength,
  focusNonce = 0,
  onUnlocked,
}) => {
  const { t } = useI18n();
  const effectivePinLen = pinLength >= 4 && pinLength <= 6 ? pinLength : 4;
  const [view, setView] = useState<"pin" | "recovery">("pin");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [shaking, setShaking] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [unlockedSuccess, setUnlockedSuccess] = useState(false);
  const [clock, setClock] = useState("");
  const [dateLabel, setDateLabel] = useState("");

  // Admin recovery state
  const [adminPassword, setAdminPassword] = useState("");
  const [showAdminPwd, setShowAdminPwd] = useState(false);
  const [recoveryAction, setRecoveryAction] = useState<RecoveryAction>("unlock_only");
  const [newPin, setNewPin] = useState("");

  const pinRef = useRef<HTMLInputElement | null>(null);
  const adminInputRef = useRef<HTMLInputElement | null>(null);
  const unlockTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (unlockTimerRef.current !== null) {
        window.clearTimeout(unlockTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!locked) return;
    if (unlockTimerRef.current !== null) {
      window.clearTimeout(unlockTimerRef.current);
      unlockTimerRef.current = null;
    }
    setView("pin");
    setPin("");
    setAdminPassword("");
    setNewPin("");
    setRecoveryAction("unlock_only");
    setError("");
    setVerifying(false);
    setUnlockedSuccess(false);

    const tick = () => {
      const now = new Date();
      setClock(
        now.toLocaleTimeString("zh-CN", {
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        })
      );
      setDateLabel(
        now.toLocaleDateString("zh-CN", {
          year: "numeric",
          month: "long",
          day: "numeric",
          weekday: "long",
        })
      );
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [locked]);

  useEffect(() => {
    if (!locked) return;
    if (view === "recovery") {
      setTimeout(() => adminInputRef.current?.focus(), 80);
    } else {
      setTimeout(() => pinRef.current?.focus(), 80);
    }
  }, [locked, view, focusNonce]);

  useEffect(() => {
    if (!locked || view !== "recovery") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setView("pin");
        setError("");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [locked, view]);

  const triggerShake = () => {
    setShaking(true);
    window.setTimeout(() => setShaking(false), 380);
  };

  const handlePinComplete = async (completedPin: string) => {
    if (verifying || unlockedSuccess) return;
    setVerifying(true);
    setError("");
    try {
      const status = await api.unlockApp(completedPin);
      setVerifying(false);
      setUnlockedSuccess(true);
      // Keep overlay visible while the OTP merge -> green "已解锁" pill animation plays out,
      // even though backend emits `auth-status-changed` (`isLocked: false`) immediately.
      unlockTimerRef.current = window.setTimeout(() => {
        unlockTimerRef.current = null;
        setPin("");
        setUnlockedSuccess(false);
        onUnlocked(status, false);
      }, 660);
    } catch (err) {
      setError(String(err));
      triggerShake();
      setPin("");
      setVerifying(false);
      window.setTimeout(() => pinRef.current?.focus(), 60);
    }
  };

  const handleAdminRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminPassword || verifying) return;
    if (recoveryAction === "reset_pin") {
      if (newPin.length < 4 || newPin.length > 6 || !/^\d+$/.test(newPin)) {
        setError("新 PIN 码必须为 4 到 6 位纯数字");
        triggerShake();
        return;
      }
    }

    setVerifying(true);
    setError("");
    try {
      const status = await api.unlockAppWithAdmin(adminPassword, {
        newPin: recoveryAction === "reset_pin" ? newPin : undefined,
        disableLock: recoveryAction === "disable_lock",
      });
      setAdminPassword("");
      setNewPin("");
      onUnlocked(status, recoveryAction !== "unlock_only");
    } catch (err) {
      setError(String(err));
      triggerShake();
      setAdminPassword("");
      window.setTimeout(() => adminInputRef.current?.focus(), 60);
    } finally {
      setVerifying(false);
    }
  };

  // Keep overlay mounted during active PIN verification & success merge animation
  // so backend `auth-status-changed` (`isLocked: false`) does not unmount it prematurely.
  const overlayVisible = locked || verifying || unlockedSuccess;

  const lockTabs: ReadonlyArray<AuthUnderlineTabItem<"pin" | "recovery">> = [
    { id: "pin", label: t("PIN 码解锁", "PIN Unlock") },
    { id: "recovery", label: t("管理员密码解锁", "Admin Password") },
  ];

  return (
    <AuthFullscreenLockShell
      visible={overlayVisible}
      zIndexClass="z-[100]"
      statusLabel={unlockedSuccess ? t("已解锁", "Unlocked") : t("应用已锁定", "App Locked")}
      verified={unlockedSuccess}
      shaking={shaking}
      clock={clock}
      dateLabel={dateLabel}
    >
      <div className="px-8 pt-8 pb-7">
        <AuthCardBrandHeader
          subtitle={
            unlockedSuccess
              ? t("身份验证通过", "Verification Succeeded")
              : t("应用安全锁", "Application Security Lock")
          }
          verified={unlockedSuccess}
          verifying={verifying}
        />

        <AuthUnderlineTabs
          tabs={lockTabs}
          activeId={view}
          layoutId="app-lock-underline-tab"
          onChange={(next) => {
            if (unlockedSuccess || verifying) return;
            setView(next);
            setError("");
          }}
          className="mt-6"
        />

        <AnimatePresence mode="wait">
          {view === "pin" ? (
            <motion.div
              key="pin-view"
              initial={{ opacity: 0, x: -8 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 8 }}
              transition={{ duration: 0.18, ease: EASE_PRECISION }}
              className="mt-5"
            >
              <div className="flex items-center justify-between mb-2.5">
                <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  {t(`请输入 ${effectivePinLen} 位 PIN 码`, `Enter ${effectivePinLen}-digit PIN`)}
                </span>
                <span className="text-xs text-zinc-400 dark:text-zinc-500">
                  {t("输完自动解锁", "Auto-unlock")}
                </span>
              </div>

              <PinSlotInput
                length={effectivePinLen}
                value={pin}
                onChange={(next) => {
                  setPin(next);
                  if (error) setError("");
                }}
                onComplete={handlePinComplete}
                disabled={verifying}
                verified={unlockedSuccess}
                verifiedLabel={t("已解锁", "Unlocked")}
                hasError={Boolean(error)}
                autoFocus={locked && view === "pin"}
                focusNonce={focusNonce}
                size="lg"
                inputRef={pinRef}
              />

              <div className="min-h-[26px] mt-3 flex items-center justify-center">
                {unlockedSuccess ? null : verifying ? (
                  <span className="text-xs text-[#2563eb] dark:text-[#60a5fa] font-medium">
                    {t("验证中...", "Verifying...")}
                  </span>
                ) : error ? (
                  <span className="text-xs text-rose-600 dark:text-rose-400 font-medium text-center">
                    {error}
                  </span>
                ) : null}
              </div>

              <div className="mt-4 pt-4 border-t border-zinc-200/75 dark:border-white/[0.07] text-center space-y-0.5 text-[11px] leading-relaxed text-zinc-400 dark:text-zinc-500">
                <p>
                  {t(
                    `已开启本机应用安全锁保护${username ? `（${username}）` : ""}`,
                    `Local application lock enabled${username ? ` (${username})` : ""}`
                  )}
                </p>
                <p>{t("忘记 PIN 码时可切换上方「管理员密码解锁」", "Switch to Admin Password above if you forgot your PIN")}</p>
              </div>
            </motion.div>
          ) : (
            <motion.form
              key="recovery-view"
              initial={{ opacity: 0, x: 8 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -8 }}
              transition={{ duration: 0.18, ease: EASE_PRECISION }}
              onSubmit={handleAdminRecovery}
              className="mt-5 space-y-4"
            >
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                    {t("管理员密码", "Admin Password")}
                  </label>
                  {username && (
                    <span className="text-[11px] font-mono text-zinc-400 dark:text-zinc-500">
                      {username}
                    </span>
                  )}
                </div>
                <div className="relative">
                  <input
                    ref={adminInputRef}
                    type={showAdminPwd ? "text" : "password"}
                    required
                    value={adminPassword}
                    onChange={(e) => {
                      setAdminPassword(e.target.value);
                      if (error) setError("");
                    }}
                    placeholder={t("请输入管理员密码", "Enter admin password")}
                    className={cn(LOGIN_FIELD_CLASS, "pr-10")}
                  />
                  <button
                    type="button"
                    onClick={() => setShowAdminPwd((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 transition"
                  >
                    {showAdminPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  {t("解锁后操作", "After unlocking")}
                </div>
                <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-zinc-100/90 dark:bg-white/[0.04] border border-zinc-200/80 dark:border-white/[0.07]">
                  {(
                    [
                      { id: "unlock_only", label: t("仅解锁", "Unlock") },
                      { id: "reset_pin", label: t("重设 PIN", "Reset PIN") },
                      { id: "disable_lock", label: t("关闭应用锁", "Disable") },
                    ] as const
                  ).map((opt) => {
                    const active = recoveryAction === opt.id;
                    return (
                      <motion.button
                        key={opt.id}
                        type="button"
                        whileTap={TAP_SCALE_SUBTLE}
                        onClick={() => {
                          setRecoveryAction(opt.id);
                          setError("");
                        }}
                        className={cn(
                          "relative py-1.5 px-2 rounded-lg text-[11.5px] font-medium transition-colors",
                          active
                            ? "text-[#2563eb] dark:text-[#60a5fa]"
                            : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200"
                        )}
                      >
                        {active && (
                          <motion.span
                            layoutId="recovery-action-pill"
                            transition={SPRING_SNAPPY}
                            className="absolute inset-0 rounded-lg bg-white dark:bg-white/[0.1] shadow-tactile"
                          />
                        )}
                        <span className="relative z-10">{opt.label}</span>
                      </motion.button>
                    );
                  })}
                </div>
              </div>

              {recoveryAction === "reset_pin" && (
                <div>
                  <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300 mb-1.5">
                    {t("新 PIN 码", "New PIN")}
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={6}
                    value={newPin}
                    onChange={(e) => {
                      setNewPin(e.target.value.replace(/\D/g, "").slice(0, 6));
                      if (error) setError("");
                    }}
                    placeholder={t("4~6 位数字", "4-6 digits")}
                    className={cn(LOGIN_FIELD_CLASS, "font-mono tracking-widest")}
                  />
                </div>
              )}

              {error && (
                <div className="text-xs text-rose-600 dark:text-rose-400 bg-rose-500/[0.08] border border-rose-500/20 rounded-xl px-3.5 py-2 text-center">
                  {error}
                </div>
              )}

              <motion.button
                type="submit"
                disabled={verifying || !adminPassword}
                whileTap={verifying || !adminPassword ? undefined : TAP_SCALE}
                transition={SPRING_SNAPPY}
                className="btn-sheen w-full py-2.5 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 shadow-[0_10px_24px_-10px_rgba(37,99,235,0.65)] transition-colors"
              >
                <Unlock className="h-3.5 w-3.5" />
                <span>{verifying ? t("验证中...", "Verifying...") : t("验证并解锁", "Verify & Unlock")}</span>
              </motion.button>
            </motion.form>
          )}
        </AnimatePresence>
      </div>
    </AuthFullscreenLockShell>
  );
};

/* ============================================================================
 * 4. First-Time Close Window Prompt Modal (Tray / Menu Bar vs Exit)
 * ========================================================================== */

interface CloseActionPromptModalProps {
  open: boolean;
  onCancel: () => void;
  onConfirm: (action: "minimize_to_tray" | "exit", remember: boolean) => Promise<void>;
}

export const CloseActionPromptModal: React.FC<CloseActionPromptModalProps> = ({
  open,
  onCancel,
  onConfirm,
}) => {
  const { t } = useI18n();
  const mac = isMacPlatform();
  const [selected, setSelected] = useState<"minimize_to_tray" | "exit">("minimize_to_tray");
  const [remember, setRemember] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const handleCancel = () => {
    if (!submitting) onCancel();
  };

  useEffect(() => {
    if (!open) return;
    setSelected("minimize_to_tray");
    setRemember(true);
    setSubmitting(false);
  }, [open]);

  const handleConfirm = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await onConfirm(selected, remember);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell
      open={open}
      onClose={handleCancel}
      zIndexClass="z-[130]"
      panelClassName="w-full max-w-[420px]"
      ariaLabelledBy="close-window-title"
      closeOnEsc
    >
            <div className="px-6 py-4 border-b border-zinc-200/80 dark:border-white/[0.08] bg-zinc-50/55 dark:bg-white/[0.015] flex items-center justify-between">
              <h2 id="close-window-title" className="text-sm font-semibold text-zinc-950 dark:text-white tracking-tight">
                {t("关闭窗口", "Close Window")}
              </h2>
              <button
                type="button"
                onClick={handleCancel}
                aria-label={t("取消", "Cancel")}
                disabled={submitting}
                className="btn-tactile p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.07]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-6 space-y-3">
              {/* Option 1: Minimize to Tray / Menu Bar */}
              <motion.button
                type="button"
                aria-pressed={selected === "minimize_to_tray"}
                autoFocus
                disabled={submitting}
                whileTap={TAP_SCALE_SUBTLE}
                transition={SPRING_SNAPPY}
                onClick={() => setSelected("minimize_to_tray")}
                className={cn(
                  "w-full text-left px-3.5 py-3 rounded-xl border transition-all flex items-center gap-3",
                  selected === "minimize_to_tray"
                    ? "border-zinc-900 dark:border-white/70 bg-zinc-50/90 dark:bg-white/[0.06] ring-1 ring-zinc-900/10 dark:ring-white/15 shadow-tactile"
                    : "border-zinc-200/95 dark:border-white/[0.08] hover:bg-zinc-50/70 dark:hover:bg-white/[0.03]"
                )}
              >
                <div
                  className={cn(
                    "h-8 w-8 rounded-lg flex items-center justify-center shrink-0 transition-colors",
                    selected === "minimize_to_tray"
                      ? "bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 shadow-hairline"
                      : "bg-zinc-100 dark:bg-white/[0.06] text-zinc-500 dark:text-zinc-400"
                  )}
                >
                  <MonitorDown className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <span className="text-xs font-semibold text-zinc-900 dark:text-white">
                    {mac ? t("隐藏到菜单栏", "Hide to Menu Bar") : t("隐藏到托盘", "Hide to System Tray")}
                  </span>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    {mac
                        ? t("应用在后台继续运行，可从菜单栏或 Dock 重新打开。", "The app keeps running. Reopen it from the menu bar or Dock.")
                        : t("应用在后台继续运行，可从系统托盘重新打开。", "The app keeps running. Reopen it from the system tray.")}
                  </p>
                </div>
              </motion.button>

              {/* Option 2: Exit Application */}
              <motion.button
                type="button"
                aria-pressed={selected === "exit"}
                disabled={submitting}
                whileTap={TAP_SCALE_SUBTLE}
                transition={SPRING_SNAPPY}
                onClick={() => setSelected("exit")}
                className={cn(
                  "w-full text-left px-3.5 py-3 rounded-xl border transition-all flex items-center gap-3",
                  selected === "exit"
                    ? "border-zinc-900 dark:border-white/70 bg-zinc-50/90 dark:bg-white/[0.06] ring-1 ring-zinc-900/10 dark:ring-white/15 shadow-tactile"
                    : "border-zinc-200/95 dark:border-white/[0.08] hover:bg-zinc-50/70 dark:hover:bg-white/[0.03]"
                )}
              >
                <div
                  className={cn(
                    "h-8 w-8 rounded-lg flex items-center justify-center shrink-0 transition-colors",
                    selected === "exit"
                      ? "bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 shadow-hairline"
                      : "bg-zinc-100 dark:bg-white/[0.06] text-zinc-500 dark:text-zinc-400"
                  )}
                >
                  <Power className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-zinc-900 dark:text-white">
                    {t("退出程序", "Quit App")}
                  </div>
                </div>
              </motion.button>

              {/* Remember Checkbox */}
              <div className="flex items-center gap-2 pt-1.5">
                <PrecisionCheckbox
                  checked={remember}
                  onChange={setRemember}
                  label={
                    <span className="text-xs text-zinc-600 dark:text-zinc-400">
                      {t("记住选择", "Remember My Choice")}
                    </span>
                  }
                />
                <InfoTip content={t("以后可在外观设置的「窗口与托盘」中修改。", "Change this later under Window & Tray in Appearance settings.")} />
              </div>

              {/* Footer Actions */}
              <div className="flex items-center justify-end gap-2 pt-3">
                <motion.button
                  type="button"
                  whileTap={TAP_SCALE}
                  transition={SPRING_SNAPPY}
                  onClick={handleCancel}
                  disabled={submitting}
                  className="px-4 py-2 rounded-xl border border-zinc-200/95 dark:border-white/[0.1] bg-white dark:bg-white/[0.03] shadow-tactile text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-white/[0.05] transition-colors"
                >
                  {t("取消", "Cancel")}
                </motion.button>
                <motion.button
                  type="button"
                  disabled={submitting}
                  whileTap={submitting ? undefined : TAP_SCALE}
                  transition={SPRING_SNAPPY}
                  onClick={handleConfirm}
                  className="btn-sheen px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-white dark:hover:bg-zinc-200 disabled:opacity-50 text-white dark:text-zinc-950 text-xs font-semibold shadow-tactile-primary transition-colors"
                >
                  {t("确定", "Confirm")}
                </motion.button>
              </div>
            </div>
    </ModalShell>
  );
};

/* ============================================================================
 * 5. One-Time Mandatory TOTP Access Gate Overlay
 * ========================================================================== */

interface MandatoryTotpOverlayProps {
  required: boolean;
  authLockedUntil?: string | null;
  focusNonce?: number;
  onUnlocked: (status: AuthStatus) => void;
}

export const MandatoryTotpOverlay: React.FC<MandatoryTotpOverlayProps> = ({
  required,
  authLockedUntil = null,
  focusNonce = 0,
  onUnlocked,
}) => {
  const { t } = useI18n();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [shaking, setShaking] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [unlockedSuccess, setUnlockedSuccess] = useState(false);
  const [lockedUntilIso, setLockedUntilIso] = useState<string | null>(authLockedUntil);
  const [lockRemainingSec, setLockRemainingSec] = useState<number>(() =>
    computeRemainingSeconds(authLockedUntil)
  );
  const [clock, setClock] = useState("");
  const [dateLabel, setDateLabel] = useState("");

  const inputRef = useRef<HTMLInputElement | null>(null);
  const unlockTimerRef = useRef<number | null>(null);
  const isLockedOut = lockRemainingSec > 0;

  useEffect(() => {
    return () => {
      if (unlockTimerRef.current !== null) {
        window.clearTimeout(unlockTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setLockedUntilIso(authLockedUntil);
    setLockRemainingSec(computeRemainingSeconds(authLockedUntil));
  }, [authLockedUntil]);

  useEffect(() => {
    if (!required || !lockedUntilIso) {
      setLockRemainingSec(0);
      return;
    }
    const tick = () => {
      const rem = computeRemainingSeconds(lockedUntilIso);
      setLockRemainingSec(rem);
      if (rem <= 0) {
        setLockedUntilIso(null);
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [required, lockedUntilIso]);

  useEffect(() => {
    if (!required) return;
    const tick = () => {
      const now = new Date();
      setClock(
        now.toLocaleTimeString("zh-CN", {
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        })
      );
      setDateLabel(
        now.toLocaleDateString("zh-CN", {
          year: "numeric",
          month: "long",
          day: "numeric",
          weekday: "long",
        })
      );
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [required]);

  useEffect(() => {
    if (!required || isLockedOut || verifying || unlockedSuccess) return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 80);
    return () => window.clearTimeout(timer);
  }, [required, isLockedOut, verifying, unlockedSuccess, focusNonce]);

  const triggerShake = () => {
    setShaking(true);
    window.setTimeout(() => setShaking(false), 380);
  };

  const syncLockoutFromBackend = () => {
    api
      .getAuthStatus()
      .then((st) => {
        setLockedUntilIso(st.authLockedUntil);
        setLockRemainingSec(computeRemainingSeconds(st.authLockedUntil));
      })
      .catch(() => {});
  };

  const handleComplete = async (digits: string) => {
    if (verifying || unlockedSuccess || isLockedOut) return;
    setVerifying(true);
    setError("");
    try {
      const status = await api.unlockMandatoryTotp(digits);
      setVerifying(false);
      setUnlockedSuccess(true);
      unlockTimerRef.current = window.setTimeout(() => {
        unlockTimerRef.current = null;
        setCode("");
        setUnlockedSuccess(false);
        onUnlocked(status);
      }, 660);
    } catch (err) {
      setError(String(err));
      triggerShake();
      setCode("");
      setVerifying(false);
      syncLockoutFromBackend();
      window.setTimeout(() => inputRef.current?.focus(), 60);
    }
  };

  const overlayVisible = required || verifying || unlockedSuccess;
  const totpRemainingSec = useTotpRemainingSeconds(overlayVisible);
  const totpUrgent = totpRemainingSec <= 5;

  return (
    <AuthFullscreenLockShell
      visible={overlayVisible}
      zIndexClass="z-[140]"
      statusLabel={
        unlockedSuccess ? t("验证通过", "Verified") : t("安全访问验证", "Access Verification")
      }
      verified={unlockedSuccess}
      shaking={shaking}
      clock={clock}
      dateLabel={dateLabel}
    >
      <div className="px-8 pt-8 pb-7">
        <AuthCardBrandHeader
          subtitle={
            unlockedSuccess
              ? t("验证通过，正在进入工作区", "Verified, opening workspace")
              : t("监视与测量管理台账 · 安全访问", "Metrology Ledger · Secure Access")
          }
          verified={unlockedSuccess}
          verifying={verifying}
        />

        <AuthUnderlineTabs
          tabs={[{ id: "totp", label: t("令牌动态码", "Authenticator") }]}
          activeId="totp"
          layoutId="mandatory-totp-underline-tab"
          className="mt-6"
        />

        <div className="mt-5">
          <div className="flex items-center justify-between mb-2.5">
            <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
              {t("请输入动态码", "Enter authenticator code")}
            </span>
            <span
              className={cn(
                "text-xs font-mono tabular-nums font-medium transition-colors",
                totpUrgent
                  ? "text-amber-600 dark:text-amber-400"
                  : "text-[#2563eb] dark:text-[#60a5fa]"
              )}
            >
              {t(`${totpRemainingSec}s 后刷新`, `Refreshes in ${totpRemainingSec}s`)}
            </span>
          </div>

          <PinSlotInput
            length={6}
            value={code}
            onChange={(next) => {
              setCode(next);
              if (error) setError("");
            }}
            onComplete={(digits) => void handleComplete(digits)}
            disabled={verifying || isLockedOut}
            verified={unlockedSuccess}
            verifiedLabel={t("已解锁", "Unlocked")}
            hasError={Boolean(error) && !isLockedOut}
            showDigits
            autoFocus={required && !isLockedOut}
            focusNonce={focusNonce}
            size="lg"
            inputRef={inputRef}
          />

          <div className="min-h-[28px] mt-3 flex items-center justify-center">
            {unlockedSuccess ? null : isLockedOut ? (
              <div className="w-full flex items-center justify-between gap-2 text-xs text-amber-700 dark:text-amber-300 bg-amber-500/[0.08] border border-amber-500/20 rounded-xl px-3.5 py-2">
                <span className="inline-flex items-center gap-1.5">
                  <Lock className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {t("验证失败次数过多，已临时锁定", "Too many failed attempts; locked")}
                  </span>
                </span>
                <span className="font-mono font-semibold tabular-nums shrink-0">
                  {formatCountdown(lockRemainingSec)}
                </span>
              </div>
            ) : verifying ? (
              <span className="text-xs text-[#2563eb] dark:text-[#60a5fa] font-medium">
                {t("验证中...", "Verifying...")}
              </span>
            ) : error ? (
              <span className="text-xs text-rose-600 dark:text-rose-400 font-medium text-center">
                {error}
              </span>
            ) : null}
          </div>

          <div className="mt-4 pt-4 border-t border-zinc-200/75 dark:border-white/[0.07] text-center space-y-0.5 text-[11px] leading-relaxed text-zinc-400 dark:text-zinc-500">
            <p>{t("该通道仅支持授权动态口令解锁", "Authorized TOTP verification required")}</p>
            <p>{t("输入 6 位动态码验证通过后即可访问本机工作区", "Enter the 6-digit code once to unlock this device")}</p>
          </div>
        </div>
      </div>
    </AuthFullscreenLockShell>
  );
};
