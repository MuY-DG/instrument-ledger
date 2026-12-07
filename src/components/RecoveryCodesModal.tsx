import React, { useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { AlertTriangle, Check, Copy, Download, ShieldCheck } from "lucide-react";
import { api } from "@/lib/api";
import { ModalShell } from "@/components/ui/MotionPrimitives";
import { PrecisionCheckbox } from "@/components/ui/FormControls";
import { GlassButton, toast } from "@/components/liquid-glass";

interface RecoveryCodesModalProps {
  open: boolean;
  username: string;
  codes: string[];
  onClose: () => void;
}

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin);
}

export const RecoveryCodesModal: React.FC<RecoveryCodesModalProps> = ({
  open,
  username,
  codes,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);

  const codesText = [
    "仪器台账 · 管理员恢复码",
    `账号: ${username}`,
    `生成时间: ${new Date().toLocaleString()}`,
    "每个恢复码只能使用一次，可在「忘记密码」时代替动态码。请妥善保管。",
    "",
    ...codes,
    "",
  ].join("\n");

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(codesText);
      setCopied(true);
      toast.success("恢复码已复制", { description: "请粘贴并妥善保管至安全位置" });
      window.setTimeout(() => setCopied(false), 1800);
    } catch (err) {
      toast.error("复制失败", { description: String(err) });
    }
  };

  const handleSave = async () => {
    try {
      const path = await save({
        defaultPath: "instrument-ledger-recovery-codes.txt",
        filters: [{ name: "Text", extensions: ["txt"] }],
      });
      if (!path) return;
      await api.writeExternalFileBase64(path, utf8ToBase64(codesText));
      toast.success("恢复码已保存", {
        action: {
          label: "打开目录",
          onAction: () => {
            api.openFolderPath(path).catch(() => {});
          },
        },
      });
    } catch (err) {
      toast.error("保存失败", { description: String(err) });
    }
  };

  return (
    <ModalShell
      open={open}
      onClose={() => {
        if (acknowledged) onClose();
      }}
      zIndexClass="z-[135]"
      panelClassName="w-full max-w-md rounded-2xl bg-white dark:bg-[#141417] border border-zinc-200/80 dark:border-white/[0.1] shadow-2xl overflow-hidden"
    >
      <div className="p-6 space-y-4">
        <div className="flex items-center gap-3 pb-3 border-b border-zinc-200/80 dark:border-white/[0.08]">
          <div className="h-10 w-10 rounded-2xl flex items-center justify-center shrink-0 bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-[15.5px] font-semibold tracking-tight text-zinc-950 dark:text-white">
              请保存一次性恢复码
            </h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              动态口令已绑定成功，手机丢失或忘记密码时可凭此恢复码重置密码
            </p>
          </div>
        </div>

        <div className="flex items-start gap-2 text-xs leading-relaxed text-amber-800 dark:text-amber-200 bg-amber-500/[0.1] border border-amber-500/25 rounded-xl px-3 py-2.5">
          <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
          <span>以下恢复码仅展示这一次，每个仅能使用一次，关闭后无法再次查看。</span>
        </div>

        <div className="grid grid-cols-2 gap-2 p-3.5 rounded-2xl border border-zinc-200/80 dark:border-white/[0.1] bg-zinc-50 dark:bg-white/[0.04]">
          {codes.map((rc) => (
            <code
              key={rc}
              className="font-mono text-xs tracking-wider text-center select-all py-0.5 text-zinc-900 dark:text-zinc-100"
            >
              {rc}
            </code>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-zinc-200 dark:border-white/15 bg-white dark:bg-white/[0.06] hover:bg-zinc-50 dark:hover:bg-white/[0.12] text-xs font-medium text-zinc-800 dark:text-zinc-100 transition cursor-pointer"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-emerald-500" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            <span>{copied ? "已复制" : "复制全部"}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-zinc-200 dark:border-white/15 bg-white dark:bg-white/[0.06] hover:bg-zinc-50 dark:hover:bg-white/[0.12] text-xs font-medium text-zinc-800 dark:text-zinc-100 transition cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>保存为 .txt</span>
          </button>
        </div>

        <div className="flex items-center justify-between gap-3 pt-1">
          <PrecisionCheckbox
            checked={acknowledged}
            onChange={setAcknowledged}
            label={
              <span className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                我已妥善保存恢复码
              </span>
            }
          />
          <GlassButton
            material="tinted"
            size="md"
            disabled={!acknowledged}
            onClick={onClose}
            className="bg-[#007AFF] text-white"
          >
            完成
          </GlassButton>
        </div>
      </div>
    </ModalShell>
  );
};
