import React, { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import {
  Check,
  Copy,
  KeyRound,
  Loader2,
  QrCode,
  Smartphone,
} from "lucide-react";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { SPRING_SNAPPY } from "@/lib/motion";
import {
  GlassActionButton,
  GlassButton,
  sweepFrom,
  sweepPage,
  toast,
  warmSweep,
} from "@/components/liquid-glass";
import type { AuthStatus, TotpSetupInfo } from "@/types";

interface OnboardingTotpStepProps {
  username: string;
  previewMode?: boolean;
  /** Render the minimalist dark/light adaptive palette vs solid porcelain (optical mode) */
  darkSurfaceAware?: boolean;
  onSkip: () => void;
  onBoundComplete: (updatedAuth?: AuthStatus, recoveryCodes?: string[]) => void;
}

const DEMO_SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";

function formatSecret(secret: string): string {
  return secret.replace(/(.{4})/g, "$1 ").trim();
}

/** Crisp decorative QR matrix shown strictly in Settings preview mode (never encodes a real secret). */
const DemoQrSvg: React.FC = () => {
  const cells: Array<[number, number]> = [
    // Top-left finder
    [0,0],[1,0],[2,0],[3,0],[4,0],[0,1],[4,1],[0,2],[2,2],[4,2],[0,3],[4,3],[0,4],[1,4],[2,4],[3,4],[4,4],
    // Top-right finder
    [10,0],[11,0],[12,0],[13,0],[14,0],[10,1],[14,1],[10,2],[12,2],[14,2],[10,3],[14,3],[10,4],[11,4],[12,4],[13,4],[14,4],
    // Bottom-left finder
    [0,10],[1,10],[2,10],[3,10],[4,10],[0,11],[4,11],[0,12],[2,12],[4,12],[0,13],[4,13],[0,14],[1,14],[2,14],[3,14],[4,14],
    // Data dots
    [6,0],[8,0],[7,1],[6,2],[8,2],[7,3],[6,4],[8,4],
    [0,6],[2,6],[4,6],[6,6],[8,6],[10,6],[12,6],[14,6],
    [1,7],[5,7],[7,7],[9,7],[11,7],[13,7],
    [0,8],[3,8],[6,8],[8,8],[10,8],[12,8],[14,8],
    [6,10],[8,10],[10,10],[12,10],[14,10],
    [7,11],[9,11],[11,11],[13,11],
    [6,12],[8,12],[10,12],[12,12],[14,12],
    [7,13],[10,13],[13,13],
    [6,14],[9,14],[11,14],[12,14],[14,14],
  ];
  return (
    <svg viewBox="0 0 15 15" className="h-full w-full text-zinc-900" shapeRendering="crispEdges">
      <rect width="15" height="15" fill="#ffffff" />
      {cells.map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill="currentColor" />
      ))}
    </svg>
  );
};

export const OnboardingTotpStep: React.FC<OnboardingTotpStepProps> = ({
  previewMode = false,
  darkSurfaceAware = true,
  onSkip,
  onBoundComplete,
}) => {
  const [loadingInfo, setLoadingInfo] = useState(!previewMode);
  const [setupInfo, setSetupInfo] = useState<TotpSetupInfo | null>(
    previewMode
      ? {
          otpauthUrl: "",
          qrPngBase64: "",
          secretBase32: DEMO_SECRET,
          keyStorage: "file",
        }
      : null
  );
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [showManualKey, setShowManualKey] = useState(false);

  const verifyBtnRef = useRef<HTMLButtonElement | null>(null);
  const busyRef = useRef(false);
  const boundResultRef = useRef<{ auth?: AuthStatus; recoveryCodes?: string[] }>({});

  // Pre-compile sweep WebGL2 shaders & Metal PSOs during idle right after card entry settles
  useEffect(() => {
    let cancelWarm: (() => void) | null = null;
    const timer = window.setTimeout(() => {
      cancelWarm = warmSweep(verifyBtnRef.current ?? undefined, "center");
    }, 360);
    return () => {
      window.clearTimeout(timer);
      cancelWarm?.();
    };
  }, []);

  useEffect(() => {
    if (previewMode) return;
    let cancelled = false;
    setLoadingInfo(true);
    setError("");
    api
      .totpBeginSetup()
      .then((info) => {
        if (!cancelled) {
          setSetupInfo(info);
          setLoadingInfo(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(String(err));
          setLoadingInfo(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [previewMode]);

  const handleConfirmAction = async () => {
    if (busyRef.current) return;
    setError("");
    const clean = code.replace(/\D/g, "");
    if (clean.length !== 6) {
      const msg = "请输入验证器 App 中显示的 6 位数字动态码";
      setError(msg);
      throw new Error(msg);
    }

    busyRef.current = true;
    try {
      if (previewMode) {
        await new Promise((resolve) => window.setTimeout(resolve, 360));
        boundResultRef.current = {};
        return;
      }

      const res = await api.totpConfirmSetup(clean);
      boundResultRef.current = {
        auth: res.auth,
        recoveryCodes: res.recoveryCodes,
      };
    } catch (err) {
      busyRef.current = false;
      throw err;
    }
  };

  const handleSkipClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    if (verifyBtnRef.current) verifyBtnRef.current.inert = true;
    const btn = event.currentTarget;
    const started = sweepPage({
      ...sweepFrom(btn, "center"),
      under: null,
      tune: { gather: 300, snap: 240 },
      work: Promise.resolve(),
      change: () => {
        flushSync(() => {
          onSkip();
        });
      },
    });
    if (!started) {
      onSkip();
    }
  };

  const dk = darkSurfaceAware;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div
        className={cn(
          "flex items-center justify-between gap-3 pb-3 border-b",
          dk ? "border-zinc-900/[0.08] dark:border-white/[0.1]" : "border-zinc-100"
        )}
      >
        <div className="flex items-center gap-3">
          <div
            className={cn(
              "h-10 w-10 rounded-2xl flex items-center justify-center shrink-0 border",
              dk
                ? "bg-zinc-900/[0.045] dark:bg-white/[0.08] border-zinc-900/[0.08] dark:border-white/[0.1] text-zinc-900 dark:text-white"
                : "bg-zinc-100 border-zinc-200/80 text-zinc-900"
            )}
          >
            <Smartphone className="h-4.5 w-4.5" />
          </div>
          <div className="flex items-center gap-2">
            <h2
              className={cn(
                "text-[16.5px] font-semibold tracking-tight",
                dk ? "text-zinc-950 dark:text-white" : "text-zinc-950"
              )}
            >
              绑定动态口令
            </h2>
            <span
              className={cn(
                "px-2 py-0.5 rounded-full text-[10px] font-medium",
                dk
                  ? "bg-zinc-900/[0.06] dark:bg-white/[0.1] text-zinc-600 dark:text-zinc-300"
                  : "bg-zinc-100 text-zinc-600"
              )}
            >
              可选
            </span>
          </div>
        </div>
      </div>

      {/* Scan QR & Verify */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!busyRef.current) {
            verifyBtnRef.current?.click();
          }
        }}
        className="space-y-4"
      >
        {loadingInfo ? (
          <div className="py-10 flex flex-col items-center justify-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <Loader2 className="h-5 w-5 animate-spin" />
            <span>正在生成动态口令密钥...</span>
          </div>
        ) : setupInfo ? (
          <>
            {/* Centered enlarged QR code; switches in-place to manual Base32 key when user cannot scan */}
            <div className="flex flex-col items-center gap-3 py-1">
              <div className="relative flex items-center justify-center w-full min-h-[196px]">
                <AnimatePresence mode="wait">
                  {!showManualKey ? (
                    <motion.div
                      key="qr-view"
                      initial={{ opacity: 0, scale: 0.96 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.96 }}
                      transition={SPRING_SNAPPY}
                      className="h-[188px] w-[188px] rounded-2xl border border-zinc-200/90 dark:border-white/15 bg-white p-2.5 shadow-sm"
                    >
                      {previewMode ? (
                        <DemoQrSvg />
                      ) : (
                        <img
                          src={`data:image/png;base64,${setupInfo.qrPngBase64}`}
                          alt="TOTP QR"
                          className="h-full w-full object-contain"
                        />
                      )}
                    </motion.div>
                  ) : (
                    <motion.div
                      key="manual-key-view"
                      initial={{ opacity: 0, scale: 0.96 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.96 }}
                      transition={SPRING_SNAPPY}
                      className={cn(
                        "w-full min-h-[188px] rounded-2xl border p-5 flex flex-col items-center justify-center gap-3.5 text-center",
                        dk
                          ? "bg-zinc-900/[0.03] dark:bg-white/[0.045] border-zinc-900/[0.09] dark:border-white/[0.12]"
                          : "bg-zinc-50 border-zinc-200/80"
                      )}
                    >
                      <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                        <KeyRound className="h-3.5 w-3.5" />
                        <span>手动输入配置密钥（Base32 · SHA1 · 6位 · 30秒）</span>
                      </div>
                      <code
                        className={cn(
                          "w-full px-3.5 py-3 rounded-xl font-mono text-[13px] leading-relaxed tracking-[0.16em] break-all select-all border",
                          dk
                            ? "bg-white/85 dark:bg-black/30 border-zinc-900/[0.08] dark:border-white/[0.1] text-zinc-900 dark:text-zinc-100"
                            : "bg-white border-zinc-200/90 text-zinc-900"
                        )}
                      >
                        {formatSecret(setupInfo.secretBase32)}
                      </code>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard
                            .writeText(setupInfo.secretBase32)
                            .then(() => {
                              setCopiedSecret(true);
                              toast.success("配置密钥已复制");
                              window.setTimeout(() => setCopiedSecret(false), 1800);
                            })
                            .catch(() => {});
                        }}
                        className={cn(
                          "inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border text-xs font-medium transition cursor-pointer",
                          dk
                            ? "border-zinc-900/10 dark:border-white/15 bg-white/80 dark:bg-white/[0.08] hover:bg-white dark:hover:bg-white/[0.14] text-zinc-800 dark:text-zinc-100"
                            : "border-zinc-200 bg-white hover:bg-zinc-50 text-zinc-800"
                        )}
                      >
                        {copiedSecret ? (
                          <Check className="h-3.5 w-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        <span>{copiedSecret ? "已复制密钥" : "复制密钥"}</span>
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <button
                type="button"
                onClick={() => setShowManualKey((v) => !v)}
                className={cn(
                  "inline-flex items-center gap-1.5 text-xs font-medium transition cursor-pointer",
                  dk
                    ? "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
                    : "text-zinc-500 hover:text-zinc-900"
                )}
              >
                {showManualKey ? (
                  <>
                    <QrCode className="h-3.5 w-3.5" />
                    <span>返回二维码扫码</span>
                  </>
                ) : (
                  <>
                    <KeyRound className="h-3.5 w-3.5" />
                    <span>无法扫码？切换为密钥</span>
                  </>
                )}
              </button>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label
                  className={cn(
                    "text-xs font-semibold",
                    dk ? "text-zinc-800 dark:text-zinc-200" : "text-zinc-800"
                  )}
                >
                  输入 6 位动态码确认绑定
                </label>
                {previewMode && (
                  <button
                    type="button"
                    onClick={() => {
                      setCode("123456");
                      setError("");
                    }}
                    className="text-[11px] font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white underline underline-offset-2 cursor-pointer"
                  >
                    填入示例码
                  </button>
                )}
              </div>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => {
                  setCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                  setError("");
                }}
                placeholder="123456"
                className={cn(
                  "precision-field w-full px-4 py-2.5 text-center font-mono text-base tracking-[0.45em] rounded-xl border",
                  dk
                    ? "bg-zinc-900/[0.04] dark:bg-white/[0.06] focus:bg-white dark:focus:bg-white/[0.1] border-zinc-900/15 dark:border-white/15 text-zinc-950 dark:text-white placeholder-zinc-400"
                    : "bg-zinc-100/75 focus:bg-white border-zinc-300/90 text-zinc-950 placeholder-zinc-400"
                )}
              />
            </div>
          </>
        ) : null}

        <AnimatePresence>
          {error && (
            <motion.div
              initial={{ opacity: 0, y: -4, height: 0 }}
              animate={{ opacity: 1, y: 0, height: "auto" }}
              exit={{ opacity: 0, y: -4, height: 0 }}
              transition={SPRING_SNAPPY}
              className="overflow-hidden"
            >
              <div className="text-xs text-rose-600 dark:text-rose-400 bg-rose-500/[0.08] border border-rose-500/20 rounded-xl px-3.5 py-2.5 font-medium">
                {error}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="flex items-center justify-between gap-3 pt-1">
          <GlassButton
            material="clear"
            tint={1}
            size="md"
            onClick={handleSkipClick}
            className={cn(
              dk ? "text-zinc-700 dark:text-zinc-200" : "text-zinc-700"
            )}
          >
            跳过，稍后设置
          </GlassButton>

          <GlassActionButton
            ref={verifyBtnRef}
            material="tinted"
            size="md"
            disabled={loadingInfo || !setupInfo || code.length !== 6}
            pendingLabel="验证中"
            successLabel="绑定成功"
            errorLabel="重试验证"
            onAction={handleConfirmAction}
            onActionError={(err) => {
              busyRef.current = false;
              setError(err instanceof Error ? err.message : String(err));
            }}
            sweep={{
              from: "center",
              tune: { gather: 520, snap: 340 },
              change: () =>
                onBoundComplete(
                  boundResultRef.current.auth,
                  boundResultRef.current.recoveryCodes
                ),
            }}
            className="bg-[#007AFF] text-white"
          >
            验证并绑定
          </GlassActionButton>
        </div>
      </form>
    </div>
  );
};
