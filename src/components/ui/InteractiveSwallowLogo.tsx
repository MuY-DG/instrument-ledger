import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import sidebarBrandMark from "@/assets/sidebar-brand.png";
import { cn } from "@/lib/utils";

export interface InteractiveSwallowHandle {
  flap: () => void;
}

interface InteractiveSwallowLogoProps {
  /** Size & color classes (inherits `currentColor`, e.g. `size-7 text-zinc-950 dark:text-zinc-100`). */
  className?: string;
  /** Accessible label when icon stands alone (e.g. collapsed sidebar). */
  label?: string;
  /** Incrementing this counter from a parent container (like a brand header) triggers a flap. */
  triggerNonce?: number;
  /** Disable self-hover listener when the parent container manages hover via `triggerNonce` or ref. */
  disableSelfHover?: boolean;
}

const SWALLOW_MASK_STYLE: React.CSSProperties = {
  maskImage: `url(${sidebarBrandMark})`,
  WebkitMaskImage: `url(${sidebarBrandMark})`,
  maskSize: "contain",
  WebkitMaskSize: "contain",
  maskRepeat: "no-repeat",
  WebkitMaskRepeat: "no-repeat",
  maskPosition: "center",
  WebkitMaskPosition: "center",
};

/**
 * Interactive Swallow Brand Mark (inspired by yetone/magpie's anatomical bird animation):
 * - At rest: draws the untouched whole silhouette so zero seams ever appear.
 * - On hover / trigger: swaps to 4 anatomically clipped parts (body, upper wing, lower wing,
 *   forked tail) that overlap inside the solid torso and play a crisp 0.9s damped flap & tail-flick.
 */
export const InteractiveSwallowLogo = React.forwardRef<
  InteractiveSwallowHandle,
  InteractiveSwallowLogoProps
>(function InteractiveSwallowLogo(
  { className, label, triggerNonce, disableSelfHover = false },
  ref
) {
  const [flapping, setFlapping] = useState(false);
  const flappingRef = useRef(false);
  const fallbackTimerRef = useRef<number | null>(null);
  const prevTriggerRef = useRef<number | undefined>(triggerNonce);

  const stopFlap = useCallback(() => {
    if (fallbackTimerRef.current !== null) {
      window.clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
    flappingRef.current = false;
    setFlapping(false);
  }, []);

  const flap = useCallback(() => {
    if (flappingRef.current) return;
    if (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    flappingRef.current = true;
    setFlapping(true);
    if (fallbackTimerRef.current !== null) {
      window.clearTimeout(fallbackTimerRef.current);
    }
    // Safety fallback in case animationend is skipped (e.g. background tab)
    fallbackTimerRef.current = window.setTimeout(stopFlap, 960);
  }, [stopFlap]);

  useImperativeHandle(ref, () => ({ flap }), [flap]);

  useEffect(() => {
    return () => {
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (triggerNonce !== undefined && triggerNonce !== prevTriggerRef.current) {
      prevTriggerRef.current = triggerNonce;
      if (triggerNonce > 0) {
        flap();
      }
    }
  }, [triggerNonce, flap]);

  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      onMouseEnter={disableSelfHover ? undefined : flap}
      onClick={disableSelfHover ? undefined : flap}
      className={cn(
        "swallow-interactive relative inline-block shrink-0 select-none overflow-visible",
        flapping && "is-flapping",
        className
      )}
    >
      {/* Whole untouched silhouette at rest (zero seams) */}
      <span
        className="swallow-whole absolute inset-0 bg-current"
        style={SWALLOW_MASK_STYLE}
      />

      {/* Articulated 4-part rig shown strictly during the 0.9s hover flap */}
      <span className="swallow-parts swallow-body absolute inset-0 overflow-visible">
        <span className="swallow-layer swallow-core">
          <span className="swallow-clip-core absolute inset-0 block">
            <span
              className="absolute inset-0 block bg-current"
              style={SWALLOW_MASK_STYLE}
            />
          </span>
        </span>
        <span
          className="swallow-layer swallow-tail"
          onAnimationEnd={(e) => {
            if (e.target === e.currentTarget) stopFlap();
          }}
        >
          <span className="swallow-clip-tail absolute inset-0 block">
            <span
              className="absolute inset-0 block bg-current"
              style={SWALLOW_MASK_STYLE}
            />
          </span>
        </span>
        <span className="swallow-layer swallow-wing-bottom">
          <span className="swallow-clip-wing-bottom absolute inset-0 block">
            <span
              className="absolute inset-0 block bg-current"
              style={SWALLOW_MASK_STYLE}
            />
          </span>
        </span>
        <span className="swallow-layer swallow-wing-top">
          <span className="swallow-clip-wing-top absolute inset-0 block">
            <span
              className="absolute inset-0 block bg-current"
              style={SWALLOW_MASK_STYLE}
            />
          </span>
        </span>
      </span>
    </span>
  );
});
