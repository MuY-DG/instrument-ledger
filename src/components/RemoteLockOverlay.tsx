import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertTriangle,
  Check,
  Clock,
  CloudDownload,
  Copy,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  WifiOff,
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
 * 1. Fullscreen Remote Lock Blocking Gate Overlay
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
  const { t, isEn } = useI18n();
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
  const [clock, setClock] = useState("");
  const [dateLabel, setDateLabel] = useState("");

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
    const tick = () => {
      const now = new Date();
      setClock(
        now.toLocaleTimeString(isEn ? "en-US" : "zh-CN", {
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        })
      );
      setDateLabel(
        now.toLocaleDateString(isEn ? "en-US" : "zh-CN", {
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
  }, [isEn]);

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
        window.setTimeout(() => setCopiedId(false), 1800);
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
        setError(
          t(
            "已与远端同步，当前设备仍处于受限状态",
            "Synced with server; this device is still restricted"
          )
        );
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
      }, 600);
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
        setError(
          t(
            "未检测到新版本安装包，请联系管理员确认发布状态",
            "No newer release found yet. Contact your administrator."
          )
        );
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
          capsule: t("首次授权激活", "First-Time Activation"),
          title: t("需要完成设备授权激活", "Device Activation Required"),
          subtitle: t(
            "请联网自动获取签名租约，或输入管理员动态口令离线应急激活",
            "Connect online to activate, or enter an administrator TOTP code for temporary offline access"
          ),
          badgeText: t("未激活", "Unactivated"),
          badgeClass:
            "bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/25",
          icon: <WifiOff className="h-5 w-5" />,
          refreshLabel: t("立即联网激活", "Activate Online"),
        };
      case "soft_totp":
        return {
          capsule: t("2 级 · 远程软锁", "Level 2 · Soft Lock"),
          title: t("需要重新验证动态口令", "Re-Verification Required"),
          subtitle: t(
            "管理员已触发远程软锁，可输入 6 位管理员动态码解锁，或等待后台解除后自动恢复",
            "Enter the 6-digit administrator TOTP code to unlock, or wait for remote release"
          ),
          badgeText: t("软锁 · 支持 TOTP / 远端恢复", "Soft Lock · TOTP / Remote"),
          badgeClass:
            "bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25",
          icon: <KeyRound className="h-5 w-5" />,
          refreshLabel: t("刷新远端状态", "Check Remote Status"),
        };
      case "dual_totp_pending":
        return {
          capsule: t("4 级 · 双重硬锁最终核验", "Level 4 · Final Verification"),
          title: t("远端已放行，请完成动态口令确认", "Remote Released · Enter TOTP"),
          subtitle: t(
            "管理员已在控制台解除远端硬锁，请输入 6 位动态口令完成最终解锁",
            "Remote lock was lifted. Enter the 6-digit administrator TOTP code to finish unlocking"
          ),
          badgeText: t("双重硬锁 · 第二阶段", "Dual Hard Lock · Stage 2"),
          badgeClass:
            "bg-purple-500/12 text-purple-700 dark:text-purple-300 border-purple-500/25",
          icon: <KeyRound className="h-5 w-5" />,
          refreshLabel: t("刷新远端状态", "Check Remote Status"),
        };
      case "hard_remote":
        return {
          capsule: t("3 级 · 远程硬锁", "Level 3 · Hard Lock"),
          title: t("此设备已被管理员远程锁定", "Device Remotely Locked"),
          subtitle: t(
            "当前锁强度禁止本地动态口令绕过，请联系管理员在控制台解除锁定后自动恢复",
            "Local TOTP unlock is disabled at this lock strength. Contact your administrator to unlock remotely."
          ),
          badgeText: t("硬锁 · 仅远端可解", "Hard Lock · Remote Only"),
          badgeClass:
            "bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/25",
          icon: <ShieldAlert className="h-5 w-5" />,
          refreshLabel: t("检查是否已解封", "Check Unlock Status"),
        };
      case "hard_dual":
        return {
          capsule: t("4 级 · 双重硬锁", "Level 4 · Dual Hard Lock"),
          title: t("此设备处于最高级别双重锁定", "Dual Hard Lock Active"),
          subtitle: t(
            "需先由管理员在控制台远端放行，随后输入 6 位管理员动态口令完成二次核验",
            "Requires remote release from the admin console first, followed by a 6-digit TOTP confirmation"
          ),
          badgeText: t("双重硬锁 · 最高强度", "Dual Hard Lock · Max"),
          badgeClass:
            "bg-purple-500/12 text-purple-700 dark:text-purple-300 border-purple-500/25",
          icon: <Lock className="h-5 w-5" />,
          refreshLabel: t("检查是否已放行", "Check Release Status"),
        };
      case "lease_expired":
        return {
          capsule: t("离线租约已到期", "Offline Lease Expired"),
          title: t("断网授权租约已超期", "Offline Lease Has Expired"),
          subtitle: status.canUnlockWithTotp
            ? t(
                `长时间未联网校验，请连接网络续租；如需应急使用，可输入动态码获取 ${status.offlineTotpGraceHours} 小时临时宽限期`,
                `Connect online to renew your signed lease, or enter a TOTP code for a ${status.offlineTotpGraceHours}h emergency grace period`
              )
            : t(
                "长时间未联网校验（后台已配置严格模式），请连接网络后点击刷新续租",
                "Offline lease expired under strict policy. Reconnect to the internet and refresh to resume."
              ),
          badgeText: t("租约到期", "Lease Expired"),
          badgeClass:
            "bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25",
          icon: <Clock className="h-5 w-5" />,
          refreshLabel: t("立即联网续租", "Renew Lease Online"),
        };
      case "clock_tampered":
        return {
          capsule: t("系统时间校验异常", "Clock Integrity Alert"),
          title: t("检测到本机系统时间异常回拨", "System Clock Rollback Detected"),
          subtitle: t(
            "请先在操作系统中恢复正确的日期和时间，然后点击下方“联网校准”恢复访问",
            "Please restore accurate date & time in your OS settings, then click Sync Online below"
          ),
          badgeText: t("时钟回拨保护", "Clock Protection"),
          badgeClass:
            "bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/25",
          icon: <AlertTriangle className="h-5 w-5" />,
          refreshLabel: t("联网校准时间", "Sync Clock Online"),
        };
      case "version_too_old":
        return {
          capsule: t("强制版本升级", "Update Required"),
          title: t("当前客户端版本过低", "App Version Outdated"),
          subtitle: t(
            `管理员要求升级至 v${status.minAppVersion} 及以上版本（当前 v${status.appVersion}）`,
            `Administrator requires v${status.minAppVersion} or newer (current v${status.appVersion})`
          ),
          badgeText: t("需升级版本", "Upgrade Required"),
          badgeClass:
            "bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/25",
          icon: <CloudDownload className="h-5 w-5" />,
          refreshLabel: t("刷新策略状态", "Refresh Policy"),
        };
      default:
        return {
          capsule: t("远程授权保护", "Remote Lock Active"),
          title: t("软件当前处于锁定状态", "Application Locked"),
          subtitle: t(
            "请联系管理员恢复访问权限",
            "Please contact your administrator to restore access"
          ),
          badgeText: status.effectiveState,
          badgeClass:
            "bg-zinc-500/12 text-zinc-700 dark:text-zinc-300 border-zinc-500/25",
          icon: <Lock className="h-5 w-5" />,
          refreshLabel: t("刷新状态", "Refresh Status"),
        };
    }
  })();

  const digitsArray = Array.from({ length: 6 }, (_, i) => code[i] || "");

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.25, ease: EASE_PRECISION }}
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
            "radial-gradient(ellipse 75% 60% at 50% 26%, rgba(255,255,255,0.92) 0%, rgba(219,234,254,0.38) 50%, rgba(226,232,240,0.68) 100%)",
        }}
      />
      <div
        className="absolute inset-0 pointer-events-none hidden dark:block"
        style={{
          background:
            "radial-gradient(ellipse 70% 56% at 50% 28%, rgba(239,68,68,0.12) 0%, rgba(37,99,235,0.12) 45%, rgba(9,9,13,0.96) 86%)",
        }}
      />

      {/* Top status capsule */}
      <motion.div
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.04, duration: 0.28 }}
        className="absolute top-[calc(1.4rem+var(--titlebar-h,0px))] inset-x-0 flex justify-center pointer-events-none"
      >
        <div className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-white/85 dark:bg-white/[0.06] border border-zinc-200/85 dark:border-white/[0.1] shadow-hairline text-[11.5px] text-zinc-600 dark:text-zinc-300 backdrop-blur-md">
          <span
            className={cn(
              "h-1.5 w-1.5 rounded-full",
              unlockedSuccess
                ? "bg-emerald-500"
                : status.effectiveState === "hard_remote" ||
                  status.effectiveState === "hard_dual" ||
                  status.effectiveState === "clock_tampered"
                ? "bg-rose-500"
                : "bg-amber-500"
            )}
          />
          <span className="font-medium text-zinc-900 dark:text-zinc-100">
            {unlockedSuccess ? t("验证通过", "Verified") : stateMeta.capsule}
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

      {/* Main Frosted Card */}
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.28, ease: EASE_PRECISION }}
        className={cn(
          "relative z-10 w-full max-w-[452px] rounded-[24px] overflow-hidden",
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
              className="h-12 w-12 rounded-[14px] flex items-center justify-center bg-zinc-950 dark:bg-white text-white dark:text-zinc-950 shadow-[0_10px_24px_-8px_rgba(9,9,11,0.38)]"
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
                    className="h-6 w-6 text-white dark:text-zinc-950"
                  />
                )}
              </AnimatePresence>
            </motion.div>

            <span
              className={cn(
                "mt-3.5 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-semibold",
                stateMeta.badgeClass
              )}
            >
              {stateMeta.badgeText}
            </span>

            <h2 className="mt-2.5 text-[18px] font-bold tracking-tight text-zinc-950 dark:text-white leading-snug">
              {unlockedSuccess
                ? t("授权验证通过，正在进入工作区", "Unlocked, opening workspace")
                : stateMeta.title}
            </h2>
            <p className="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed max-w-[360px]">
              {stateMeta.subtitle}
            </p>
          </div>

          {/* Custom Admin Reason Banner */}
          {status.reason &&
            status.reason !== stateMeta.subtitle &&
            !unlockedSuccess && (
              <div className="mt-4 px-3.5 py-2.5 rounded-xl bg-zinc-100/90 dark:bg-white/[0.045] border border-zinc-200/80 dark:border-white/[0.08] text-xs text-zinc-700 dark:text-zinc-200 leading-relaxed text-center select-text">
                {status.reason}
              </div>
            )}

          {/* Optional TOTP 6-digit Unlock Input */}
          {status.canUnlockWithTotp && !unlockedSuccess && (
            <div className="mt-5">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  {t("管理员 6 位动态口令", "6-digit Administrator TOTP")}
                </span>
                <span
                  className={cn(
                    "text-xs font-mono tabular-nums font-medium",
                    totpUrgent
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-[#2563eb] dark:text-[#60a5fa]"
                  )}
                >
                  {t(`${totpRemaining}s 后刷新`, `Refreshes in ${totpRemaining}s`)}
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
                  aria-label={t("管理员动态口令", "Administrator TOTP code")}
                  className="absolute inset-0 opacity-0 cursor-text"
                />
                {digitsArray.map((d, idx) => {
                  const focused = !verifying && !isLockedOut && idx === Math.min(code.length, 5);
                  return (
                    <div
                      key={idx}
                      className={cn(
                        "h-12 rounded-xl border flex items-center justify-center font-mono text-lg font-bold tabular-nums transition-all",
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

          {/* Error / Throttle Feedback */}
          <div className="min-h-[24px] mt-3.5 flex items-center justify-center">
            {isLockedOut ? (
              <div className="w-full flex items-center justify-between gap-2 text-xs text-amber-700 dark:text-amber-300 bg-amber-500/[0.08] border border-amber-500/20 rounded-xl px-3.5 py-2">
                <span className="inline-flex items-center gap-1.5">
                  <Lock className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {t("验证失败过多，已临时锁定", "Too many attempts; locked")}
                  </span>
                </span>
                <span className="font-mono font-semibold tabular-nums shrink-0">
                  {formatCountdown(lockRemainingSec)}
                </span>
              </div>
            ) : error ? (
              <p className="text-xs text-rose-600 dark:text-rose-400 font-medium text-center leading-relaxed">
                {error}
              </p>
            ) : status.lastSyncError && !refreshing ? (
              <p className="text-[11px] text-zinc-400 dark:text-zinc-500 text-center leading-relaxed">
                {t("最近联网状态：", "Last network check: ")}
                {status.lastSyncError}
              </p>
            ) : null}
          </div>

          {/* Primary Actions */}
          {!unlockedSuccess && (
            <div className="mt-4 flex flex-col gap-2">
              {status.effectiveState === "version_too_old" && (
                <button
                  type="button"
                  disabled={updatingApp}
                  onClick={() => void handleCheckAndUpdate()}
                  className="w-full h-10 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-xs font-semibold flex items-center justify-center gap-2 transition disabled:opacity-50 cursor-pointer"
                >
                  {updatingApp ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CloudDownload className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {updatingApp
                      ? t("正在获取更新...", "Downloading update...")
                      : t("立即检查并更新软件", "Check & Install Update")}
                  </span>
                </button>
              )}

              <button
                type="button"
                disabled={refreshing || verifying}
                onClick={() => void handleRefresh()}
                className={cn(
                  "w-full h-10 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition disabled:opacity-50 cursor-pointer",
                  status.canUnlockWithTotp || status.effectiveState === "version_too_old"
                    ? "bg-zinc-100 hover:bg-zinc-200/80 dark:bg-white/[0.07] dark:hover:bg-white/[0.11] text-zinc-800 dark:text-zinc-100 border border-zinc-200/80 dark:border-white/[0.09]"
                    : "bg-zinc-950 hover:bg-zinc-800 dark:bg-white dark:hover:bg-zinc-200 text-white dark:text-zinc-950"
                )}
              >
                <RefreshCw
                  className={cn("h-3.5 w-3.5", refreshing && "animate-spin")}
                />
                <span>
                  {refreshing
                    ? t("正在连接授权服务...", "Contacting server...")
                    : stateMeta.refreshLabel}
                </span>
              </button>
            </div>
          )}

          {/* Footer Device ID & Metadata */}
          <div className="mt-5 pt-4 border-t border-zinc-200/75 dark:border-white/[0.08] flex items-center justify-between gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="shrink-0">{t("本机设备 ID", "Device ID")}</span>
              <code className="px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-white/[0.07] font-mono text-[11px] text-zinc-800 dark:text-zinc-200 truncate select-all">
                {status.deviceId}
              </code>
            </div>
            <button
              type="button"
              onClick={handleCopyDeviceId}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-100 hover:bg-zinc-200/80 dark:bg-white/[0.07] dark:hover:bg-white/[0.12] text-zinc-700 dark:text-zinc-200 font-medium shrink-0 transition cursor-pointer"
            >
              {copiedId ? (
                <>
                  <Check className="h-3 w-3 text-emerald-500" />
                  <span>{t("已复制", "Copied")}</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  <span>{t("复制", "Copy")}</span>
                </>
              )}
            </button>
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[10.5px] text-zinc-400 dark:text-zinc-500">
            <span>
              v{status.appVersion}
              {status.policyEpoch > 0 ? ` · Epoch #${status.policyEpoch}` : ""}
            </span>
            <span>
              {t("本地台账数据安全保留，不会被删除", "Local ledger data remains intact")}
            </span>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
};

/* ============================================================================
 * 2. Level 1 Readonly Freeze Top Banner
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
      // ignore banner quick-refresh failure silently
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="shrink-0 z-30 no-print bg-sky-500/[0.1] dark:bg-sky-500/[0.14] border-b border-sky-500/25 px-4 py-1.5 flex items-center justify-between gap-3 text-xs text-sky-900 dark:text-sky-100">
      <div className="flex items-center gap-2 min-w-0">
        <Lock className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
        <span className="font-semibold shrink-0">
          {t("远程只读冻结（1 级）", "Remote Read-Only Freeze")}
        </span>
        <span className="text-sky-800/85 dark:text-sky-200/85 truncate">
          {status.reason ||
            t(
              "仅允许查看、导出与备份，暂禁止新增、编辑或删除数据",
              "Viewing, exporting, and local backup remain available; edits are disabled"
            )}
        </span>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {status.leaseRemainingSeconds !== null && (
          <span className="hidden sm:inline font-mono text-[11px] text-sky-700/80 dark:text-sky-300/80">
            {t("租约剩余 ", "Lease ")}
            {formatRemainingDuration(status.leaseRemainingSeconds, t)}
          </span>
        )}
        <button
          type="button"
          disabled={refreshing}
          onClick={() => void handleRefresh()}
          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-white/80 dark:bg-white/[0.1] border border-sky-500/25 hover:bg-white dark:hover:bg-white/[0.16] text-[11px] font-medium transition cursor-pointer"
        >
          <RefreshCw className={cn("h-3 w-3", refreshing && "animate-spin")} />
          <span>{t("刷新状态", "Refresh")}</span>
        </button>
      </div>
    </div>
  );
};

/* ============================================================================
 * 3. Settings Modal Device ID & Remote Authorization Card
 * ========================================================================== */

interface RemoteLockDeviceCardProps {
  status: RemoteLockStatus | null;
  onUpdated?: (next: RemoteLockStatus) => void;
}

export const RemoteLockDeviceCard: React.FC<RemoteLockDeviceCardProps> = ({
  status,
  onUpdated,
}) => {
  const { t, isEn } = useI18n();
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
        window.setTimeout(() => setCopied(false), 1800);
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
        label: t("未启用远程锁", "Not Configured"),
        cls: "bg-zinc-500/10 border-zinc-500/20 text-zinc-600 dark:text-zinc-400",
      }
    : localStatus.isReadonly
    ? {
        label: t("只读冻结", "Read-Only"),
        cls: "bg-sky-500/10 border-sky-500/25 text-sky-700 dark:text-sky-300",
      }
    : localStatus.inOfflineGrace
    ? {
        label: t("离线应急宽限中", "Offline Grace"),
        cls: "bg-amber-500/10 border-amber-500/25 text-amber-700 dark:text-amber-300",
      }
    : {
        label: t("授权正常", "Authorized"),
        cls: "bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300",
      };

  const formatIso = (iso: string | null) => {
    if (!iso) return t("暂无", "None");
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString(isEn ? "en-US" : "zh-CN", { hour12: false });
  };

  return (
    <div className="p-4 rounded-xl bg-zinc-50/80 dark:bg-white/[0.025] border border-zinc-200/80 dark:border-white/[0.08] space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-9 w-9 rounded-xl bg-white dark:bg-white/[0.06] border border-zinc-200/80 dark:border-white/[0.09] shadow-hairline flex items-center justify-center text-zinc-700 dark:text-zinc-200 shrink-0">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                {t("设备标识与远程授权", "Device Identity & Remote Lease")}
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
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border bg-emerald-500/10 border-emerald-500/20 text-[10.5px] font-medium text-emerald-700 dark:text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  {t("实时在线", "Live")}
                </span>
              )}
            </div>
            <div className="mt-1 flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400">
                {t("设备 ID：", "Device ID: ")}
              </span>
              <code className="px-1.5 py-0.5 rounded bg-white dark:bg-white/[0.06] border border-zinc-200/80 dark:border-white/[0.09] font-mono text-[11px] text-zinc-800 dark:text-zinc-200 select-all">
                {localStatus.deviceId}
              </code>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-white/[0.09] transition cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-500" />
                    <span>{t("已复制", "Copied")}</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    <span>{t("复制", "Copy")}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {localStatus.configured && (
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void handleRefresh()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200/95 dark:border-white/[0.1] bg-white dark:bg-white/[0.04] hover:bg-zinc-50 dark:hover:bg-white/[0.08] text-xs font-medium text-zinc-700 dark:text-zinc-200 shadow-tactile shrink-0 disabled:opacity-50 transition cursor-pointer"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
            <span>{refreshing ? t("同步中...", "Syncing...") : t("立即校验", "Sync Now")}</span>
          </button>
        )}
      </div>

      {localStatus.configured && (
        <div className="grid grid-cols-2 gap-2 pt-2 border-t border-zinc-200/70 dark:border-white/[0.07] text-[11px]">
          <div>
            <span className="text-zinc-400 dark:text-zinc-500">
              {t("离线租约剩余：", "Lease Remaining: ")}
            </span>
            <span className="font-mono font-medium text-zinc-700 dark:text-zinc-200">
              {formatRemainingDuration(localStatus.leaseRemainingSeconds, t)}
            </span>
          </div>
          <div>
            <span className="text-zinc-400 dark:text-zinc-500">
              {t("策略版本：", "Policy Epoch: ")}
            </span>
            <span className="font-mono font-medium text-zinc-700 dark:text-zinc-200">
              #{localStatus.policyEpoch} ({localStatus.policySource})
            </span>
          </div>
          <div className="col-span-2 text-zinc-400 dark:text-zinc-500 flex items-center justify-between gap-2 flex-wrap">
            <span>
              {t("租约到期：", "Lease Expires: ")}
              <span className="font-mono text-zinc-600 dark:text-zinc-300">
                {formatIso(localStatus.leaseExpiresAt)}
              </span>
            </span>
            <span>
              {t("上次联网：", "Last Sync: ")}
              <span className="font-mono text-zinc-600 dark:text-zinc-300">
                {formatIso(localStatus.lastCheckedAt)}
              </span>
            </span>
          </div>
          {localStatus.activeEndpoint && (
            <div className="col-span-2 text-zinc-400 dark:text-zinc-500 flex items-center justify-between gap-2 flex-wrap">
              <span className="truncate">
                {t("授权节点：", "Endpoint: ")}
                <span className="font-mono text-zinc-600 dark:text-zinc-300">
                  {localStatus.activeEndpoint}
                </span>
              </span>
              {Boolean(localStatus.bootstrapRevision && localStatus.bootstrapRevision > 0) && (
                <span className="font-mono text-zinc-500 dark:text-zinc-400">
                  {t(`容灾迁移 rev#${localStatus.bootstrapRevision}`, `Failover rev#${localStatus.bootstrapRevision}`)}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="text-[11px] text-rose-600 dark:text-rose-400">{error}</div>
      )}
    </div>
  );
};
