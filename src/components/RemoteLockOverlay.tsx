import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Check,
  CloudDownload,
  Copy,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { EASE_PRECISION, SPRING_SNAPPY } from "@/lib/motion";
import {
  InteractiveSwallowLogo,
  type InteractiveSwallowHandle,
} from "@/components/ui/InteractiveSwallowLogo";
import type { RemoteLockStatus } from "@/types";

function formatRemainingDuration(
  seconds: number | null,
  t: (zh: string, en: string) => string
): string {
  if (seconds === null || seconds <= 0) {
    return t("已到期", "Expired");
  }
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) {
    return t(`${days} 天 ${hours} 小时`, `${days}d ${hours}h`);
  }
  if (hours > 0) {
    return t(`${hours} 小时 ${mins} 分钟`, `${hours}h ${mins}m`);
  }
  return t(`${Math.max(1, mins)} 分钟`, `${Math.max(1, mins)}m`);
}

function useTotpSeconds(active: boolean): number {
  const compute = () => 30 - (Math.floor(Date.now() / 1000) % 30);
  const [sec, setSec] = useState(compute);
  useEffect(() => {
    if (!active) return;
    setSec(compute());
    const id = window.setInterval(() => setSec(compute()), 250);
    return () => window.clearInterval(id);
  }, [active]);
  return sec;
}

function computeLockoutRemaining(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 0;
  return Math.max(0, Math.ceil((ts - Date.now()) / 1000));
}

function formatCountdown(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, "0")}` : `${s}s`;
}

/* ============================================================================
 * 1. Minimal Fullscreen Remote Lock Gate Overlay
 * ========================================================================== */

interface RemoteLockOverlayProps {
  status: RemoteLockStatus;
  authLockedUntil?: string | null;
  focusNonce?: number;
  onStatusUpdated: (next: RemoteLockStatus) => void;
}

export const RemoteLockOverlay: React.FC<RemoteLockOverlayProps> = ({
  status,
  authLockedUntil = null,
  focusNonce = 0,
  onStatusUpdated,
}) => {
  const { t } = useI18n();
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [shaking, setShaking] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [updatingApp, setUpdatingApp] = useState(false);
  const [unlockedSuccess, setUnlockedSuccess] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [lockedUntilIso, setLockedUntilIso] = useState<string | null>(
    authLockedUntil
  );
  const [lockRemainingSec, setLockRemainingSec] = useState<number>(() =>
    computeLockoutRemaining(authLockedUntil)
  );

  const inputRef = useRef<HTMLInputElement | null>(null);
  const logoRef = useRef<InteractiveSwallowHandle | null>(null);
  const unlockTimerRef = useRef<number | null>(null);

  const isLockedOut = lockRemainingSec > 0;
  const totpRemaining = useTotpSeconds(status.canUnlockWithTotp);
  const totpUrgent = totpRemaining <= 5;

  useEffect(() => {
    return () => {
      if (unlockTimerRef.current !== null) {
        window.clearTimeout(unlockTimerRef.current);
      }
    };
  }, []);

  // Clear stale error / partial code whenever remote policy state or epoch transitions
  useEffect(() => {
    setError("");
    setCode("");
  }, [status.effectiveState, status.policyEpoch]);

  useEffect(() => {
    setLockedUntilIso(authLockedUntil);
    setLockRemainingSec(computeLockoutRemaining(authLockedUntil));
  }, [authLockedUntil]);

  useEffect(() => {
    if (!lockedUntilIso) {
      setLockRemainingSec(0);
      return;
    }
    const tick = () => {
      const rem = computeLockoutRemaining(lockedUntilIso);
      setLockRemainingSec(rem);
      if (rem <= 0) setLockedUntilIso(null);
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [lockedUntilIso]);

  useEffect(() => {
    if (!status.canUnlockWithTotp || isLockedOut || verifying || unlockedSuccess) {
      return;
    }
    const timer = window.setTimeout(() => inputRef.current?.focus(), 80);
    return () => window.clearTimeout(timer);
  }, [
    status.canUnlockWithTotp,
    status.effectiveState,
    isLockedOut,
    verifying,
    unlockedSuccess,
    focusNonce,
  ]);

  const triggerShake = () => {
    setShaking(true);
    window.setTimeout(() => setShaking(false), 380);
  };

  const handleCopyDeviceId = () => {
    navigator.clipboard
      ?.writeText(status.deviceId)
      .then(() => {
        setCopiedId(true);
        window.setTimeout(() => setCopiedId(false), 1600);
      })
      .catch(() => {});
  };

  const handleRefresh = async () => {
    if (refreshing || verifying) return;
    setRefreshing(true);
    setError("");
    try {
      const next = await api.refreshRemoteLockStatus();
      onStatusUpdated(next);
      if (next.isBlocking) {
        setError(t("当前仍处于受限状态", "Still restricted"));
      }
    } catch (err) {
      setError(String(err));
      triggerShake();
    } finally {
      setRefreshing(false);
    }
  };

  const handleTotpSubmit = async (digits: string) => {
    if (verifying || unlockedSuccess || isLockedOut || !status.canUnlockWithTotp) {
      return;
    }
    setVerifying(true);
    setError("");
    try {
      const next = await api.unlockRemoteLockWithTotp(digits);
      setVerifying(false);
      setUnlockedSuccess(true);
      unlockTimerRef.current = window.setTimeout(() => {
        unlockTimerRef.current = null;
        setCode("");
        setUnlockedSuccess(false);
        onStatusUpdated(next);
      }, 450);
    } catch (err) {
      setError(String(err));
      triggerShake();
      setCode("");
      setVerifying(false);
      api
        .getAuthStatus()
        .then((st) => {
          setLockedUntilIso(st.authLockedUntil);
          setLockRemainingSec(computeLockoutRemaining(st.authLockedUntil));
        })
        .catch(() => {});
      window.setTimeout(() => inputRef.current?.focus(), 60);
    }
  };

  const handleCodeChange = (raw: string) => {
    const digits = raw.replace(/\D/g, "").slice(0, 6);
    setCode(digits);
    if (error) setError("");
    if (digits.length === 6) {
      void handleTotpSubmit(digits);
    }
  };

  const handleCheckAndUpdate = async () => {
    if (updatingApp) return;
    setUpdatingApp(true);
    setError("");
    try {
      const res = await api.checkForUpdates();
      if (!res.hasUpdate) {
        setError(t("暂未检测到新版本", "No newer release found"));
        return;
      }
      await api.downloadAndLaunchUpdate();
    } catch (err) {
      setError(String(err));
    } finally {
      setUpdatingApp(false);
    }
  };

  const stateMeta = (() => {
    switch (status.effectiveState) {
      case "unactivated":
        return {
          badge: t("未激活", "Unactivated"),
          badgeClass:
            "bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/25",
          title: t("等待设备激活", "Activation Required"),
          hint: t("联网激活，或输入动态码临时使用", "Connect online or enter TOTP"),
          refreshLabel: t("联网激活", "Activate"),
        };
      case "soft_totp":
        return {
          badge: t("软锁", "Soft Lock"),
          badgeClass:
            "bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25",
          title: t("验证动态口令", "Verification Required"),
          hint: t("输入 6 位动态码或等待后台解除", "Enter TOTP or wait for release"),
          refreshLabel: t("刷新状态", "Refresh"),
        };
      case "dual_totp_pending":
        return {
          badge: t("二次核验", "Stage 2"),
          badgeClass:
            "bg-purple-500/12 text-purple-700 dark:text-purple-300 border-purple-500/25",
          title: t("输入动态口令解锁", "Final Verification"),
          hint: t("远端已放行，请输入 6 位动态码", "Remote released · enter TOTP"),
          refreshLabel: t("刷新状态", "Refresh"),
        };
      case "hard_remote":
        return {
          badge: t("硬锁", "Hard Lock"),
          badgeClass:
            "bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/25",
          title: t("设备已锁定", "Device Locked"),
          hint: t("请联系管理员解除锁定", "Contact administrator to unlock"),
          refreshLabel: t("检查状态", "Check Status"),
        };
      case "hard_dual":
        return {
          badge: t("双重锁定", "Dual Lock"),
          badgeClass:
            "bg-purple-500/12 text-purple-700 dark:text-purple-300 border-purple-500/25",
          title: t("等待远端放行", "Dual Lock Active"),
          hint: t("需管理员放行后再验证动态码", "Requires remote release + TOTP"),
          refreshLabel: t("检查状态", "Check Status"),
        };
      case "lease_expired":
        return {
          badge: t("租约到期", "Expired"),
          badgeClass:
            "bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25",
          title: t("离线授权已到期", "Offline Lease Expired"),
          hint: status.canUnlockWithTotp
            ? t("请联网续租或输入动态码", "Reconnect or enter TOTP")
            : t("请联网后刷新续租", "Connect online to renew"),
          refreshLabel: t("联网续租", "Renew Online"),
        };
      case "clock_tampered":
        return {
          badge: t("时间异常", "Clock Alert"),
          badgeClass:
            "bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/25",
          title: t("系统时间异常", "Clock Rollback"),
          hint: t("请校准系统时间后联网刷新", "Fix system clock then sync"),
          refreshLabel: t("联网校准", "Sync Clock"),
        };
      case "version_too_old":
        return {
          badge: t("需要更新", "Update"),
          badgeClass:
            "bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/25",
          title: t("请更新软件版本", "Update Required"),
          hint: t(
            `最低要求 v${status.minAppVersion.replace(/^v/i, "")}`,
            `Minimum v${status.minAppVersion.replace(/^v/i, "")}`
          ),
          refreshLabel: t("刷新状态", "Refresh"),
        };
      default:
        return {
          badge: t("受限", "Restricted"),
          badgeClass:
            "bg-zinc-500/12 text-zinc-700 dark:text-zinc-300 border-zinc-500/25",
          title: t("设备暂不可用", "Access Restricted"),
          hint: t("请联系管理员", "Contact administrator"),
          refreshLabel: t("刷新状态", "Refresh"),
        };
    }
  })();

  // Prefer concise admin custom reason when set; never duplicate subtitle + reason
  const customReason = status.reason?.trim() || "";
  const primaryHint =
    customReason &&
    status.effectiveState !== "version_too_old" &&
    status.effectiveState !== "clock_tampered"
      ? customReason
      : stateMeta.hint;

  const digitsArray = Array.from({ length: 6 }, (_, i) => code[i] || "");

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.22, ease: EASE_PRECISION }}
      className={cn(
        "fixed inset-0 z-[160] flex flex-col items-center justify-center px-6 pb-6 pt-[calc(1.5rem+var(--titlebar-h,0px))] select-none no-print overflow-y-auto",
        "bg-[#eef2f8]/[0.94] dark:bg-[#09090d]/[0.95] backdrop-blur-2xl"
      )}
    >
      <div className="absolute inset-0 bg-precision-grid-light dark:bg-precision-grid opacity-70 pointer-events-none" />
      <div
        className="absolute inset-0 pointer-events-none dark:hidden"
        style={{
          background:
            "radial-gradient(ellipse 75% 60% at 50% 26%, rgba(255,255,255,0.92) 0%, rgba(219,234,254,0.36) 50%, rgba(226,232,240,0.65) 100%)",
        }}
      />
      <div
        className="absolute inset-0 pointer-events-none hidden dark:block"
        style={{
          background:
            "radial-gradient(ellipse 70% 56% at 50% 28%, rgba(239,68,68,0.1) 0%, rgba(37,99,235,0.1) 45%, rgba(9,9,13,0.96) 86%)",
        }}
      />

      {/* Compact Frosted Card */}
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.24, ease: EASE_PRECISION }}
        className={cn(
          "relative z-10 w-full max-w-[388px] rounded-[24px] overflow-hidden",
          "bg-white/[0.95] dark:bg-[#131319]/[0.92] backdrop-blur-2xl",
          "border border-white/90 dark:border-white/[0.1]",
          "shadow-[0_28px_80px_-20px_rgba(15,23,42,0.2),0_2px_10px_rgba(15,23,42,0.05)] dark:shadow-[0_32px_90px_-18px_rgba(0,0,0,0.88)]",
          shaking && "animate-shake"
        )}
      >
        <div className="px-7 pt-7 pb-6">
          {/* Header */}
          <div className="flex flex-col items-center text-center">
            <motion.div
              animate={unlockedSuccess ? { scale: [1, 1.05, 1] } : { scale: 1 }}
              transition={SPRING_SNAPPY}
              onClick={() => logoRef.current?.flap()}
              className="h-11 w-11 rounded-[14px] flex items-center justify-center bg-zinc-950 dark:bg-white text-white dark:text-zinc-950 shadow-[0_10px_24px_-8px_rgba(9,9,11,0.38)]"
            >
              <AnimatePresence mode="wait" initial={false}>
                {unlockedSuccess ? (
                  <Check key="ok" className="h-5 w-5 stroke-[2.4]" />
                ) : verifying || refreshing ? (
                  <Loader2 key="spin" className="h-5 w-5 animate-spin" />
                ) : (
                  <InteractiveSwallowLogo
                    key="logo"
                    ref={logoRef}
                    disableSelfHover
                    className="h-5 w-5 text-white dark:text-zinc-950"
                  />
                )}
              </AnimatePresence>
            </motion.div>

            <span
              className={cn(
                "mt-3.5 inline-flex items-center px-2.5 py-0.5 rounded-full border text-[11px] font-semibold",
                stateMeta.badgeClass
              )}
            >
              {unlockedSuccess ? t("已解锁", "Unlocked") : stateMeta.badge}
            </span>

            <h2 className="mt-2 text-[17px] font-bold tracking-tight text-zinc-950 dark:text-white leading-snug">
              {unlockedSuccess
                ? t("验证通过", "Verified")
                : stateMeta.title}
            </h2>

            {!unlockedSuccess && (
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed max-w-[300px] select-text">
                {primaryHint}
              </p>
            )}
          </div>

          {/* 6-digit TOTP Input */}
          {status.canUnlockWithTotp && !unlockedSuccess && (
            <div className="mt-5">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11.5px] font-medium text-zinc-500 dark:text-zinc-400">
                  {t("动态口令", "TOTP Code")}
                </span>
                <span
                  className={cn(
                    "text-[11.5px] font-mono tabular-nums font-semibold",
                    totpUrgent
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-[#2563eb] dark:text-[#60a5fa]"
                  )}
                >
                  {totpRemaining}s
                </span>
              </div>

              <div
                onClick={() => inputRef.current?.focus()}
                className="relative grid grid-cols-6 gap-2 cursor-text"
              >
                <input
                  ref={inputRef}
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  disabled={verifying || isLockedOut}
                  onChange={(e) => handleCodeChange(e.target.value)}
                  aria-label={t("动态口令", "TOTP code")}
                  className="absolute inset-0 opacity-0 cursor-text"
                />
                {digitsArray.map((d, idx) => {
                  const focused =
                    !verifying && !isLockedOut && idx === Math.min(code.length, 5);
                  return (
                    <div
                      key={idx}
                      className={cn(
                        "h-11 rounded-xl border flex items-center justify-center font-mono text-base font-bold tabular-nums transition-all",
                        "bg-zinc-50/90 dark:bg-white/[0.04]",
                        focused
                          ? "border-[#2563eb] dark:border-[#60a5fa] ring-2 ring-[#2563eb]/20"
                          : d
                          ? "border-zinc-300 dark:border-white/[0.18] text-zinc-950 dark:text-white"
                          : "border-zinc-200/90 dark:border-white/[0.09] text-zinc-400"
                      )}
                    >
                      {d}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Feedback (only rendered when relevant) */}
          {(isLockedOut || error) && (
            <div className="mt-3.5">
              {isLockedOut ? (
                <div className="w-full flex items-center justify-between gap-2 text-xs text-amber-700 dark:text-amber-300 bg-amber-500/[0.08] border border-amber-500/20 rounded-xl px-3 py-2">
                  <span className="inline-flex items-center gap-1.5">
                    <Lock className="h-3.5 w-3.5 shrink-0" />
                    <span>{t("尝试过多，已临时锁定", "Temporarily locked")}</span>
                  </span>
                  <span className="font-mono font-semibold tabular-nums shrink-0">
                    {formatCountdown(lockRemainingSec)}
                  </span>
                </div>
              ) : (
                <p className="text-xs text-rose-600 dark:text-rose-400 font-medium text-center leading-relaxed">
                  {error}
                </p>
              )}
            </div>
          )}

          {/* Primary Actions */}
          {!unlockedSuccess && (
            <div className="mt-5 flex flex-col gap-2">
              {status.effectiveState === "version_too_old" && (
                <button
                  type="button"
                  disabled={updatingApp}
                  onClick={() => void handleCheckAndUpdate()}
                  className="btn-tactile w-full h-9 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-xs font-semibold flex items-center justify-center gap-2 transition disabled:opacity-50 cursor-pointer"
                >
                  {updatingApp ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CloudDownload className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {updatingApp
                      ? t("正在更新...", "Updating...")
                      : t("立即更新", "Update Now")}
                  </span>
                </button>
              )}

              <button
                type="button"
                disabled={refreshing || verifying}
                onClick={() => void handleRefresh()}
                className={cn(
                  "btn-tactile w-full h-9 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition disabled:opacity-50 cursor-pointer",
                  status.canUnlockWithTotp ||
                    status.effectiveState === "version_too_old"
                    ? "bg-zinc-100 hover:bg-zinc-200/80 dark:bg-white/[0.07] dark:hover:bg-white/[0.11] text-zinc-800 dark:text-zinc-100 border border-zinc-200/80 dark:border-white/[0.09]"
                    : "bg-zinc-950 hover:bg-zinc-800 dark:bg-white dark:hover:bg-zinc-200 text-white dark:text-zinc-950"
                )}
              >
                <RefreshCw
                  className={cn("h-3.5 w-3.5", refreshing && "animate-spin")}
                />
                <span>
                  {refreshing
                    ? t("同步中...", "Syncing...")
                    : stateMeta.refreshLabel}
                </span>
              </button>
            </div>
          )}

          {/* Minimal Footer */}
          <div className="mt-5 pt-3.5 border-t border-zinc-200/75 dark:border-white/[0.08] flex items-center justify-between gap-2 text-[11px] text-zinc-400 dark:text-zinc-500">
            <button
              type="button"
              onClick={handleCopyDeviceId}
              title={t("点击复制设备 ID", "Click to copy Device ID")}
              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-zinc-100/90 hover:bg-zinc-200/80 dark:bg-white/[0.06] dark:hover:bg-white/[0.1] font-mono text-[11px] text-zinc-700 dark:text-zinc-300 transition cursor-pointer min-w-0"
            >
              <span className="truncate">{status.deviceId}</span>
              {copiedId ? (
                <Check className="h-3 w-3 text-emerald-500 shrink-0" />
              ) : (
                <Copy className="h-3 w-3 opacity-60 shrink-0" />
              )}
            </button>
            <span className="font-mono shrink-0">v{status.appVersion}</span>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};

/* ============================================================================
 * 2. Level 1 Readonly Top Banner (Compact)
 * ========================================================================== */

interface RemoteLockReadonlyBannerProps {
  status: RemoteLockStatus;
  onRefreshed: (next: RemoteLockStatus) => void;
}

export const RemoteLockReadonlyBanner: React.FC<
  RemoteLockReadonlyBannerProps
> = ({ status, onRefreshed }) => {
  const { t } = useI18n();
  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const next = await api.refreshRemoteLockStatus();
      onRefreshed(next);
    } catch {
      // ignore
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="shrink-0 z-30 no-print bg-sky-500/[0.09] dark:bg-sky-500/[0.13] border-b border-sky-500/20 px-4 py-1.5 flex items-center justify-between gap-3 text-xs text-sky-900 dark:text-sky-100">
      <div className="flex items-center gap-2 min-w-0">
        <Lock className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
        <span className="font-semibold shrink-0">
          {t("只读模式", "Read-Only")}
        </span>
        <span className="text-sky-800/80 dark:text-sky-200/80 truncate">
          {status.reason?.trim() || t("仅可查看与导出", "View & export only")}
        </span>
      </div>
      <button
        type="button"
        disabled={refreshing}
        onClick={() => void handleRefresh()}
        className="btn-tactile inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-white/80 dark:bg-white/[0.1] border border-sky-500/25 hover:bg-white dark:hover:bg-white/[0.16] text-[11px] font-medium shrink-0 transition cursor-pointer"
      >
        <RefreshCw className={cn("h-3 w-3", refreshing && "animate-spin")} />
        <span>{t("刷新", "Refresh")}</span>
      </button>
    </div>
  );
};

/* ============================================================================
 * 3. Compact Settings Modal Device Authorization Card
 * ========================================================================== */

interface RemoteLockDeviceCardProps {
  status: RemoteLockStatus | null;
  onUpdated?: (next: RemoteLockStatus) => void;
}

export const RemoteLockDeviceCard: React.FC<RemoteLockDeviceCardProps> = ({
  status,
  onUpdated,
}) => {
  const { t } = useI18n();
  const [localStatus, setLocalStatus] = useState<RemoteLockStatus | null>(status);
  const [refreshing, setRefreshing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (status) {
      setLocalStatus(status);
    } else {
      api
        .getRemoteLockStatus()
        .then(setLocalStatus)
        .catch(() => {});
    }
  }, [status]);

  if (!localStatus) return null;

  const handleCopy = () => {
    navigator.clipboard
      ?.writeText(localStatus.deviceId)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      })
      .catch(() => {});
  };

  const handleRefresh = async () => {
    if (refreshing || !localStatus.configured) return;
    setRefreshing(true);
    setError("");
    try {
      const next = await api.refreshRemoteLockStatus();
      setLocalStatus(next);
      onUpdated?.(next);
    } catch (err) {
      setError(String(err));
    } finally {
      setRefreshing(false);
    }
  };

  const badge = !localStatus.configured
    ? {
        label: t("未启用", "Off"),
        cls: "bg-zinc-500/10 border-zinc-500/20 text-zinc-600 dark:text-zinc-400",
      }
    : localStatus.isReadonly
    ? {
        label: t("只读", "Read-Only"),
        cls: "bg-sky-500/10 border-sky-500/25 text-sky-700 dark:text-sky-300",
      }
    : localStatus.inOfflineGrace
    ? {
        label: t("离线宽限", "Grace"),
        cls: "bg-amber-500/10 border-amber-500/25 text-amber-700 dark:text-amber-300",
      }
    : {
        label: t("正常", "Active"),
        cls: "bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300",
      };

  const metaTooltip = [
    localStatus.policyEpoch > 0 ? `Epoch #${localStatus.policyEpoch}` : "",
    localStatus.activeEndpoint || "",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="p-3.5 rounded-xl bg-zinc-50/80 dark:bg-white/[0.025] border border-zinc-200/80 dark:border-white/[0.08] space-y-2.5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-8 w-8 rounded-lg bg-white dark:bg-white/[0.06] border border-zinc-200/80 dark:border-white/[0.09] shadow-hairline flex items-center justify-center text-zinc-700 dark:text-zinc-200 shrink-0">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
            <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              {t("设备授权", "Device License")}
            </span>
            <span
              className={cn(
                "inline-flex items-center px-2 py-0.5 rounded-full border text-[10.5px] font-medium",
                badge.cls
              )}
            >
              {badge.label}
            </span>
            {localStatus.configured && localStatus.realtimeConnected && (
              <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-emerald-600 dark:text-emerald-400">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                {t("在线", "Live")}
              </span>
            )}
          </div>
        </div>

        {localStatus.configured && (
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void handleRefresh()}
            className="btn-tactile inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-zinc-200/95 dark:border-white/[0.1] bg-white dark:bg-white/[0.04] hover:bg-zinc-50 dark:hover:bg-white/[0.08] text-[11.5px] font-medium text-zinc-700 dark:text-zinc-200 shadow-tactile shrink-0 disabled:opacity-50 transition cursor-pointer"
          >
            <RefreshCw className={cn("h-3 w-3", refreshing && "animate-spin")} />
            <span>{refreshing ? t("同步中", "Syncing") : t("同步", "Sync")}</span>
          </button>
        )}
      </div>

      <div
        title={metaTooltip}
        className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-200/65 dark:border-white/[0.06] text-[11px]"
      >
        <button
          type="button"
          onClick={handleCopy}
          title={t("点击复制设备 ID", "Click to copy Device ID")}
          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white dark:bg-white/[0.06] border border-zinc-200/80 dark:border-white/[0.09] font-mono text-[11px] text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.1] transition cursor-pointer min-w-0"
        >
          <span className="truncate">{localStatus.deviceId}</span>
          {copied ? (
            <Check className="h-3 w-3 text-emerald-500 shrink-0" />
          ) : (
            <Copy className="h-3 w-3 opacity-55 shrink-0" />
          )}
        </button>

        {localStatus.configured && (
          <span className="text-zinc-400 dark:text-zinc-500 font-mono tabular-nums shrink-0">
            {t("租约 ", "Lease ")}
            <span className="text-zinc-600 dark:text-zinc-300 font-medium">
              {formatRemainingDuration(localStatus.leaseRemainingSeconds, t)}
            </span>
          </span>
        )}
      </div>

      {error && (
        <div className="text-[11px] text-rose-600 dark:text-rose-400">{error}</div>
      )}
    </div>
  );
};
