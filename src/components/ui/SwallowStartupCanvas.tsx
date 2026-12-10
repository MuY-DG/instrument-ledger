import React, { useRef } from "react";
import { motion } from "motion/react";
import sidebarBrandMark from "@/assets/sidebar-brand.png";
import { cn } from "@/lib/utils";
import { EASE_PRECISION } from "@/lib/motion";
import {
  InteractiveSwallowLogo,
  type InteractiveSwallowHandle,
} from "@/components/ui/InteractiveSwallowLogo";
import type { OnboardingPhase } from "@/components/ui/OpticalStartupCanvas";

export type SwallowAnimPhase = "breathing" | "settling" | "gliding";

interface SwallowBackdropProps {
  phase: OnboardingPhase;
  swallowPhase: SwallowAnimPhase;
}

/**
 * Minimalist monochrome architectural studio backdrop for the Swallow startup flow.
 * Strictly zero loud colors; includes crisp subtle calibration geometry and soft
 * studio tonal bands so Liquid Glass (clear) visibly bends and refracts the canvas.
 */
export const SwallowBackdrop: React.FC<SwallowBackdropProps> = ({
  phase,
  swallowPhase,
}) => {
  const revealed = swallowPhase === "gliding" || phase !== "intro";
  const focused = phase === "setup" || phase === "totp";

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-[#f4f5f7] dark:bg-[#090a0d] transition-colors duration-700"
    >
      {/* Pure minimalist monochrome studio lighting field */}
      <div
        className="absolute inset-0 transition-opacity duration-1000 dark:hidden"
        style={{
          backgroundImage: [
            "radial-gradient(62% 52% at 50% 42%, rgba(255, 255, 255, 0.96) 0%, rgba(235, 237, 242, 0.72) 56%, rgba(220, 224, 232, 0.92) 100%)",
            "linear-gradient(128deg, rgba(15, 23, 42, 0.045) 0%, rgba(255, 255, 255, 0) 38%, rgba(15, 23, 42, 0.05) 74%, rgba(255, 255, 255, 0.35) 100%)",
          ].join(", "),
        }}
      />
      <div
        className="absolute inset-0 hidden dark:block transition-opacity duration-1000"
        style={{
          backgroundImage: [
            "radial-gradient(58% 50% at 50% 42%, rgba(38, 41, 49, 0.85) 0%, rgba(15, 17, 22, 0.92) 58%, rgba(7, 8, 11, 1) 100%)",
            "linear-gradient(132deg, rgba(255, 255, 255, 0.04) 0%, rgba(255, 255, 255, 0) 42%, rgba(255, 255, 255, 0.03) 78%, rgba(0, 0, 0, 0.3) 100%)",
          ].join(", "),
        }}
      />

      {/* Soft monochrome ambient glow behind the centered stage (zero lines, circles, or slashes) */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: revealed ? (focused ? 0.55 : 1) : 0 }}
        transition={{ duration: 0.9, ease: EASE_PRECISION }}
        className="absolute inset-x-0 top-[52%] -translate-y-1/2 flex justify-center"
      >
        <div
          className="h-[190px] w-[520px] rounded-full opacity-75 dark:opacity-45"
          style={{
            backgroundImage:
              "radial-gradient(closest-side, rgba(161, 161, 170, 0.2), rgba(161, 161, 170, 0.05) 55%, rgba(161, 161, 170, 0) 100%)",
          }}
        />
      </motion.div>
    </div>
  );
};

interface SwallowLogoMarkProps {
  /** Lifecycle phase of the swallow intro animation */
  phase: SwallowAnimPhase;
  /** Compact stationary variant for setup/TOTP card headers */
  compact?: boolean;
  className?: string;
}

/**
 * Minimalist Swallow brand mark (from `sidebar-brand.png`):
 * - `breathing`: calm breathing-lamp luminance (zero scale pulsing, strictly monochrome)
 *   with an angled optical light beam gliding across the clipped swallow silhouette.
 * - `settling`: breathing smoothly settles to steady full luminance and the beam fades out.
 * - `gliding`: the swallow comes alive with an organic soaring bank & serene floating glide.
 */
export const SwallowLogoMark: React.FC<SwallowLogoMarkProps> = ({
  phase,
  compact = false,
  className,
}) => {
  const compactLogoRef = useRef<InteractiveSwallowHandle | null>(null);
  const maskStyle: React.CSSProperties = {
    maskImage: `url(${sidebarBrandMark})`,
    WebkitMaskImage: `url(${sidebarBrandMark})`,
    maskSize: "contain",
    WebkitMaskSize: "contain",
    maskRepeat: "no-repeat",
    WebkitMaskRepeat: "no-repeat",
    maskPosition: "center",
    WebkitMaskPosition: "center",
  };

  if (compact) {
    return (
      <div
        onMouseEnter={() => compactLogoRef.current?.flap()}
        onClick={() => compactLogoRef.current?.flap()}
        className={cn(
          "relative flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-zinc-900/[0.045] dark:bg-white/[0.08] border border-zinc-900/[0.08] dark:border-white/[0.1]",
          className
        )}
      >
        <InteractiveSwallowLogo
          ref={compactLogoRef}
          disableSelfHover
          className="h-6 w-6 text-zinc-900 dark:text-zinc-100"
        />
      </div>
    );
  }

  const isBreathing = phase === "breathing";
  const isGliding = phase === "gliding";

  return (
    <div
      className={cn(
        "relative flex h-[108px] w-[108px] items-center justify-center select-none",
        className
      )}
    >
      {/* Subtle monochrome slipstream arc that traces cleanly when the swallow starts gliding */}
      <motion.svg
        viewBox="0 0 140 140"
        className="pointer-events-none absolute -inset-4 h-[140px] w-[140px] text-zinc-900 dark:text-white"
        fill="none"
        aria-hidden="true"
      >
        <motion.path
          d="M 18 96 Q 56 108 112 76"
          stroke="currentColor"
          strokeOpacity="0.16"
          strokeWidth="1.2"
          strokeLinecap="round"
          initial={{ pathLength: 0, opacity: 0 }}
          animate={
            isGliding
              ? { pathLength: 1, opacity: 1 }
              : { pathLength: 0, opacity: 0 }
          }
          transition={{ duration: 0.9, delay: 0.12, ease: EASE_PRECISION }}
        />
        <motion.path
          d="M 28 106 Q 62 114 98 92"
          stroke="currentColor"
          strokeOpacity="0.09"
          strokeWidth="1"
          strokeLinecap="round"
          initial={{ pathLength: 0, opacity: 0 }}
          animate={
            isGliding
              ? { pathLength: 1, opacity: 1 }
              : { pathLength: 0, opacity: 0 }
          }
          transition={{ duration: 0.95, delay: 0.22, ease: EASE_PRECISION }}
        />
      </motion.svg>

      {/* Outer motion layer: stationary during breathing/settling (zero scale pulse!), then comes alive & glides */}
      <motion.div
        animate={
          isGliding
            ? {
                y: [0, -5, -1.5, -6, 0],
                x: [0, 3.5, 0.5, -2.5, 0],
                rotate: [0, -2.6, 0.8, -1.4, 0],
              }
            : { y: 0, x: 0, rotate: 0 }
        }
        transition={
          isGliding
            ? {
                duration: 5.4,
                delay: 0.45,
                repeat: Infinity,
                ease: "easeInOut",
              }
            : { duration: 0.4, ease: EASE_PRECISION }
        }
        className="relative h-[84px] w-[84px]"
      >
        {/* Clipped Swallow Silhouette Container */}
        <div
          className="relative h-full w-full overflow-hidden"
          style={maskStyle}
        >
          {/* Base monochrome silhouette: smooth breathing-lamp luminance (zero scale pulse!),
              then smoothly interpolates from current opacity to solid 1.0 with zero snap */}
          <motion.div
            initial={{ opacity: 0.3 }}
            animate={
              isBreathing
                ? { opacity: [0.3, 0.95, 0.3] }
                : { opacity: 1 }
            }
            transition={
              isBreathing
                ? {
                    duration: 1.65,
                    repeat: Infinity,
                    ease: "easeInOut",
                  }
                : {
                    duration: 0.72,
                    ease: EASE_PRECISION,
                  }
            }
            className="absolute inset-0 bg-zinc-900 dark:bg-zinc-100"
          />

          {/* Angled luminous light beam sweeping cleanly inside the swallow silhouette */}
          <motion.div
            initial={{ opacity: 1 }}
            animate={{ opacity: isBreathing ? 1 : 0 }}
            transition={{ duration: 0.65, ease: "easeOut" }}
            className="pointer-events-none absolute inset-0 overflow-hidden"
          >
            {/* Light mode: crisp porcelain-white specular beam sweeping across deep charcoal silhouette */}
            <div
              className="animate-swallow-beam absolute -inset-y-4 w-[68%] dark:hidden"
              style={{
                background:
                  "linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.45) 36%, rgba(255,255,255,0.95) 50%, rgba(255,255,255,0.45) 64%, rgba(255,255,255,0) 100%)",
              }}
            />
            {/* Dark mode: luminous pure-white metallic gleam sweeping across silver silhouette */}
            <div
              className="animate-swallow-beam hidden dark:block absolute -inset-y-4 w-[68%]"
              style={{
                background:
                  "linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.28) 34%, rgba(255,255,255,1) 50%, rgba(255,255,255,0.28) 66%, rgba(255,255,255,0) 100%)",
              }}
            />
          </motion.div>
        </div>
      </motion.div>
    </div>
  );
};
