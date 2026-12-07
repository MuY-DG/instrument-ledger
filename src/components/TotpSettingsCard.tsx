import React, { useEffect, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Loader2,
  RefreshCw,
  Smartphone,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { InfoTip } from "@/components/InfoTip";
import { PrecisionCheckbox } from "@/components/ui/FormControls";
import type { TotpSetupInfo } from "@/types";

export interface TotpGuardState {
  active: boolean;
  isRecoveryCodes: boolean;
}

interface TotpSettingsCardProps {
  username: string;
  totpEnabled: boolean;
  recoveryCodesRemaining: number;
  onNotify: (msg: string, type?: "success" | "error") => void;
  onGuardChange?: (state: TotpGuardState) => void;
}

type Stage =
  | { kind: "idle" }
  | { kind: "setup"; info: TotpSetupInfo }
  | { kind: "codes"; codes: string[] }
  | { kind: "password"; action: "disable" | "regenerate" };

const INPUT_CLS =
  "precision-field w-full px-3 py-2 text-xs sm:text-sm rounded-xl border border-zinc-200/95 dark:border-white/[0.1] bg-[#fafafa] hover:bg-white focus:bg-white dark:bg-white/[0.03] dark:focus:bg-white/[0.05] text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500";
const BTN_SECONDARY =
  "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-white/[0.12] bg-white dark:bg-white/[0.04] hover:bg-zinc-50 dark:hover:bg-white/[0.08] text-xs font-medium text-zinc-700 dark:text-zinc-200 transition shrink-0 disabled:opacity-50";
const BTN_PRIMARY =
  "inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 dark:bg-white dark:hover:bg-zinc-200 disabled:opacity-50 text-white dark:text-zinc-950 text-xs font-semibold shadow-hairline transition shrink-0";

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin);
}

function formatSecret(secret: string): string {
  return secret.replace(/(.{4})/g, "$1 ").trim();
}

export const TotpSettingsCard: React.FC<TotpSettingsCardProps> = ({
  username,
  totpEnabled,
  recoveryCodesRemaining,
  onNotify,
  onGuardChange,
}) => {
  const { t } = useI18n();
  const [stage, setStage] = useState<Stage>({ kind: "idle" });
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const isRecoveryCodes = stage.kind === "codes" && !acknowledged;
    const active = stage.kind !== "idle" && !(stage.kind === "codes" && acknowledged);
    onGuardChange?.({ active, isRecoveryCodes });
  }, [stage.kind, acknowledged, onGuardChange]);

  useEffect(() => {
    return () => {
      onGuardChange?.({ active: false, isRecoveryCodes: false });
    };
  }, [onGuardChange]);

  const reset = () => {
    setStage({ kind: "idle" });
    setCode("");
    setPassword("");
    setAcknowledged(false);
    setCopiedSecret(false);
    setError("");
  };

  const beginSetup = async () => {
    setBusy(true);
    setError("");
    try {
      const info = await api.totpBeginSetup();
      setCode("");
      setStage({ kind: "setup", info });
    } catch (err) {
      onNotify(String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const confirmSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await api.totpConfirmSetup(code.trim());
      setAcknowledged(false);
      setStage({ kind: "codes", codes: res.recoveryCodes });
      onNotify(t("动态口令绑定成功", "Authenticator bound successfully"), "success");
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const submitPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (stage.kind !== "password") return;
    setBusy(true);
    setError("");
    try {
      if (stage.action === "disable") {
        await api.totpDisable(password);
        onNotify(t("已解除动态口令绑定", "Authenticator removed"), "success");
        reset();
      } else {
        const res = await api.totpRegenerateRecoveryCodes(password);
        setPassword("");
        setAcknowledged(false);
        setStage({ kind: "codes", codes: res.recoveryCodes });
        onNotify(t("已生成新的恢复码，旧恢复码已作废", "New recovery codes generated"), "success");
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const codesText = (codes: string[]) =>
    [
      t("仪器台账 · 管理员恢复码", "Instrument Ledger · Admin recovery codes"),
      `${t("账号", "Account")}: ${username}`,
      `${t("生成时间", "Generated")}: ${new Date().toLocaleString()}`,
      t(
        "每个恢复码只能使用一次，可在“忘记密码”时代替动态码。请妥善保管。",
        "Each code can be used once in place of a TOTP code when resetting your password."
      ),
      "",
      ...codes,
      "",
    ].join("\n");

  const copyCodes = async (codes: string[]) => {
    try {
      await navigator.clipboard.writeText(codesText(codes));
      onNotify(t("恢复码已复制", "Recovery codes copied"), "success");
    } catch (err) {
      onNotify(String(err), "error");
    }
  };

  const downloadCodes = async (codes: string[]) => {
    try {
      const path = await save({
        defaultPath: "instrument-ledger-recovery-codes.txt",
        filters: [{ name: "Text", extensions: ["txt"] }],
      });
      if (!path) return;
      await api.writeExternalFileBase64(path, utf8ToBase64(codesText(codes)));
      onNotify(t("恢复码已保存", "Recovery codes saved"), "success");
    } catch (err) {
      onNotify(String(err), "error");
    }
  };

  return (
    <div className="rounded-2xl border border-zinc-200/85 dark:border-white/[0.08] bg-zinc-50/50 dark:bg-white/[0.02] overflow-hidden">
      <div className="px-5 py-4 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-9 w-9 rounded-xl bg-white dark:bg-white/[0.06] border border-zinc-200/80 dark:border-white/[0.08] flex items-center justify-center text-indigo-500 shrink-0">
            <Smartphone className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-semibold text-zinc-900 dark:text-white">
                {t("动态口令 (TOTP)", "Authenticator (TOTP)")}
              </span>
              <InfoTip
                content={t(
                  "绑定后可用验证器 App 的 6 位动态码代替密码登录，也可在忘记密码时用于重置。仅在本机生效，不随云同步或备份迁移。",
                  "Sign in with a 6-digit code instead of your password, or use it to reset a forgotten password. Device-local; never synced or backed up."
                )}
              />
              {totpEnabled ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-[10.5px] font-medium text-emerald-700 dark:text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  {t("已绑定", "Enabled")}
                </span>
              ) : (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-zinc-100 dark:bg-white/[0.06] text-[10.5px] font-medium text-zinc-500 dark:text-zinc-400">
                  {t("未绑定", "Not set")}
                </span>
              )}
            </div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
              {totpEnabled
                ? t(
                    `剩余恢复码 ${recoveryCodesRemaining} 个`,
                    `${recoveryCodesRemaining} recovery codes left`
                  )
                : t("支持 Google / Microsoft Authenticator 等", "Works with Google / Microsoft Authenticator, etc.")}
            </div>
          </div>
        </div>

        {stage.kind === "idle" && (
          <div className="flex items-center gap-2">
            {totpEnabled ? (
              <>
                <button
                  type="button"
                  className={BTN_SECONDARY}
                  onClick={() => {
                    setError("");
                    setPassword("");
                    setStage({ kind: "password", action: "regenerate" });
                  }}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  {t("重新生成恢复码", "New recovery codes")}
                </button>
                <button
                  type="button"
                  className={cn(BTN_SECONDARY, "text-rose-600 dark:text-rose-400")}
                  onClick={() => {
                    setError("");
                    setPassword("");
                    setStage({ kind: "password", action: "disable" });
                  }}
                >
                  {t("解除绑定", "Remove")}
                </button>
              </>
            ) : (
              <button type="button" className={BTN_PRIMARY} onClick={beginSetup} disabled={busy}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Smartphone className="h-3.5 w-3.5" />}
                {t("绑定动态口令", "Set up")}
              </button>
            )}
          </div>
        )}
      </div>

      <AnimatePresence initial={false}>
        {stage.kind !== "idle" && (
          <motion.div
            key={stage.kind}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="overflow-hidden"
          >
            <div className="px-5 pb-5 pt-4 border-t border-zinc-200/80 dark:border-white/[0.07] bg-white dark:bg-[#141418] space-y-3.5">
              {stage.kind === "setup" && (
                <form onSubmit={confirmSetup} className="space-y-3.5">
                  <div className="flex gap-4 items-start flex-wrap">
                    <img
                      src={`data:image/png;base64,${stage.info.qrPngBase64}`}
                      alt="TOTP QR"
                      className="h-36 w-36 rounded-xl border border-zinc-200 dark:border-white/[0.1] bg-white p-1.5 shrink-0"
                    />
                    <div className="flex-1 min-w-[180px] space-y-2 text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                      <p>
                        {t(
                          "1. 用验证器 App 扫描左侧二维码；无法扫码时可手动输入密钥：",
                          "1. Scan the QR code with your authenticator app, or enter this key manually:"
                        )}
                      </p>
                      <div className="flex items-center gap-2">
                        <code className="px-2 py-1 rounded-lg bg-zinc-100 dark:bg-white/[0.06] font-mono text-[11px] tracking-wider break-all select-all">
                          {formatSecret(stage.info.secretBase32)}
                        </code>
                        <button
                          type="button"
                          title={t("复制密钥", "Copy key")}
                          className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-white/[0.07]"
                          onClick={() => {
                            navigator.clipboard
                              .writeText(stage.info.secretBase32)
                              .then(() => {
                                setCopiedSecret(true);
                                onNotify(t("密钥已复制", "Secret key copied"), "success");
                                window.setTimeout(() => setCopiedSecret(false), 1800);
                              })
                              .catch((err) => onNotify(String(err), "error"));
                          }}
                        >
                          {copiedSecret ? (
                            <Check className="h-3.5 w-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                      <p>{t("2. 输入 App 中显示的 6 位动态码完成绑定。", "2. Enter the 6-digit code shown in the app.")}</p>
                      <input
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={7}
                        required
                        autoFocus
                        value={code}
                        onChange={(e) => {
                          setCode(e.target.value.replace(/[^\d]/g, "").slice(0, 6));
                          setError("");
                        }}
                        placeholder="123456"
                        className={cn(INPUT_CLS, "font-mono tracking-[0.3em] max-w-[180px]")}
                      />
                    </div>
                  </div>
                  {error && <ErrorBox msg={error} />}
                  <div className="flex justify-end gap-2">
                    <button type="button" className={BTN_SECONDARY} onClick={reset}>
                      {t("取消", "Cancel")}
                    </button>
                    <button type="submit" className={BTN_PRIMARY} disabled={busy || code.length !== 6}>
                      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                      {t("验证并绑定", "Verify & enable")}
                    </button>
                  </div>
                </form>
              )}

              {stage.kind === "codes" && (
                <div className="space-y-3.5">
                  <div className="flex items-start gap-2 text-[11px] leading-relaxed text-amber-700 dark:text-amber-300 bg-amber-500/[0.08] border border-amber-500/20 rounded-xl px-3 py-2">
                    <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                    <span>
                      {t(
                        "请立即保存以下恢复码。它们只显示这一次，每个只能使用一次；手机丢失时可用于找回密码。",
                        "Save these recovery codes now. They are shown only once and each can be used once to reset your password."
                      )}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 p-3 rounded-xl bg-zinc-50 dark:bg-white/[0.03] border border-zinc-200/80 dark:border-white/[0.07]">
                    {stage.codes.map((c) => (
                      <code key={c} className="font-mono text-xs tracking-wider text-zinc-800 dark:text-zinc-100 text-center select-all">
                        {c}
                      </code>
                    ))}
                  </div>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex gap-2">
                      <button type="button" className={BTN_SECONDARY} onClick={() => void copyCodes(stage.codes)}>
                        <Copy className="h-3.5 w-3.5" />
                        {t("复制", "Copy")}
                      </button>
                      <button type="button" className={BTN_SECONDARY} onClick={() => void downloadCodes(stage.codes)}>
                        <Download className="h-3.5 w-3.5" />
                        {t("保存为 txt", "Save as .txt")}
                      </button>
                    </div>
                    <div className="flex items-center gap-3">
                      <PrecisionCheckbox
                        checked={acknowledged}
                        onChange={setAcknowledged}
                        label={
                          <span className="text-xs text-zinc-700 dark:text-zinc-200">
                            {t("我已妥善保存", "I have saved them")}
                          </span>
                        }
                      />
                      <button type="button" className={BTN_PRIMARY} disabled={!acknowledged} onClick={reset}>
                        {t("完成", "Done")}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {stage.kind === "password" && (
                <form onSubmit={submitPassword} className="space-y-3.5">
                  <p className="text-xs text-zinc-600 dark:text-zinc-300">
                    {stage.action === "disable"
                      ? t(
                          "解除后将无法使用动态码登录或找回密码，所有恢复码同时作废。请输入管理员密码确认。",
                          "Removing disables code sign-in and password recovery; all recovery codes are revoked. Enter your password to confirm."
                        )
                      : t(
                          "生成新恢复码后，旧恢复码将全部作废。请输入管理员密码确认。",
                          "Generating new codes revokes all existing ones. Enter your password to confirm."
                        )}
                  </p>
                  <input
                    type="password"
                    required
                    autoFocus
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setError("");
                    }}
                    placeholder={t("管理员密码", "Admin password")}
                    className={INPUT_CLS}
                  />
                  {error && <ErrorBox msg={error} />}
                  <div className="flex justify-end gap-2">
                    <button type="button" className={BTN_SECONDARY} onClick={reset}>
                      {t("取消", "Cancel")}
                    </button>
                    <button
                      type="submit"
                      disabled={busy || !password}
                      className={cn(
                        BTN_PRIMARY,
                        stage.action === "disable" &&
                          "bg-rose-600 hover:bg-rose-700 dark:bg-rose-500 dark:hover:bg-rose-600 dark:text-white"
                      )}
                    >
                      {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      {stage.action === "disable" ? t("确认解除", "Remove") : t("生成", "Generate")}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

const ErrorBox: React.FC<{ msg: string }> = ({ msg }) => (
  <div className="flex items-start gap-2 text-xs text-rose-600 dark:text-rose-400 bg-rose-500/[0.08] border border-rose-500/20 rounded-xl px-3 py-2">
    <X className="h-3.5 w-3.5 mt-0.5 shrink-0" />
    <span>{msg}</span>
  </div>
);
