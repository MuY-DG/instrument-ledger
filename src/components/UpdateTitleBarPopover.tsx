import React, { useEffect, useRef, useState } from "react";
import { Download, Loader2, Settings2 } from "lucide-react";
import { version as APP_VERSION } from "../../package.json";
import { useI18n } from "@/lib/i18n";
import { formatFileSize } from "@/lib/status";
import { MarkdownNotes } from "@/components/MarkdownNotes";
import {
  GlassPopover,
  GlassPopoverClose,
  GlassPopoverContent,
  GlassPopoverDescription,
  GlassPopoverTitle,
  GlassPopoverTrigger,
} from "@/components/liquid-glass";
import type { UpdateCheckResult, UpdateDownloadProgress } from "@/types";

interface UpdateTitleBarPopoverProps {
  availableUpdate: UpdateCheckResult | null;
  updatingApp: boolean;
  updateProgress: UpdateDownloadProgress | null;
  /** Disable interactions and fold popover while modals, lock screen, or onboarding are open */
  disabled?: boolean;
  onInstallUpdate: () => Promise<void>;
  onOpenUpdateSettings: () => void;
}

function formatReleaseDate(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

export const UpdateTitleBarPopover: React.FC<UpdateTitleBarPopoverProps> = ({
  availableUpdate,
  updatingApp,
  updateProgress,
  disabled = false,
  onInstallUpdate,
  onOpenUpdateSettings,
}) => {
  const { t, isEn } = useI18n();
  const [open, setOpen] = useState(false);
  const autoOpenedVersionRef = useRef<string | null>(null);

  const hasUpdate = Boolean(availableUpdate?.hasUpdate);
  const visible = hasUpdate || updatingApp;
  const currentVersion = availableUpdate?.currentVersion || APP_VERSION;
  const latestVersion = availableUpdate?.latestVersion || "";
  const percent = Math.max(0, Math.min(100, Math.round(updateProgress?.percent ?? 0)));

  // Fold popover immediately whenever a blocking overlay opens or update clears
  useEffect(() => {
    if ((disabled || !visible) && open) {
      setOpen(false);
    }
  }, [disabled, visible, open]);

  // Automatically unfold the Liquid Glass Popover once per newly detected version
  useEffect(() => {
    if (disabled || !hasUpdate || !latestVersion) return;
    if (autoOpenedVersionRef.current === latestVersion) return;
    autoOpenedVersionRef.current = latestVersion;
    const timer = window.setTimeout(() => {
      setOpen(true);
    }, 240);
    return () => window.clearTimeout(timer);
  }, [disabled, hasUpdate, latestVersion]);

  // Only render in the titlebar when an update has been detected or is installing
  if (!visible) return null;

  const publishedDate = formatReleaseDate(availableUpdate?.publishedAt);
  const assetSizeText =
    availableUpdate && availableUpdate.assetSize > 0
      ? formatFileSize(availableUpdate.assetSize)
      : "";

  const triggerLabel = updatingApp
    ? isEn
      ? `Updating ${percent}%`
      : `更新中 ${percent}%`
    : isEn
      ? `Update v${latestVersion}`
      : `发现更新 v${latestVersion}`;

  return (
    <div
      data-tauri-drag-region="false"
      onMouseDown={(e) => e.stopPropagation()}
      className="flex shrink-0 items-center"
    >
      <GlassPopover open={open} onOpenChange={setOpen} from="top" tempo="quick">
        <GlassPopoverTrigger
          size="xs"
          disabled={disabled}
          data-tauri-drag-region="false"
          onMouseDown={(e) => e.stopPropagation()}
          aria-label={t(`发现新版本 v${latestVersion}`, `Update available v${latestVersion}`)}
          className="text-[#007AFF] data-[glass-tone=light]:text-[#007AFF] data-[glass-tone=dark]:text-sky-300"
        >
          {updatingApp ? (
            <Loader2 className="animate-spin text-[#007AFF] dark:text-sky-300" />
          ) : (
            <span
              className="relative flex size-2 shrink-0 items-center justify-center"
              aria-hidden="true"
            >
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#007AFF]/60" />
              <span className="relative inline-flex size-1.5 rounded-full bg-[#007AFF]" />
            </span>
          )}
          {triggerLabel}
        </GlassPopoverTrigger>

        <GlassPopoverContent
          over="edge"
          side="bottom"
          align="end"
          zIndex={140}
          className="w-[332px] p-4"
        >
          <div className="flex items-start justify-between gap-2 px-1">
            <div className="min-w-0">
              <GlassPopoverTitle className="!px-0 flex items-center gap-1.5">
                <span>{t("发现新版本", "Update Available")}</span>
              </GlassPopoverTitle>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] opacity-75">
                <span className="font-mono font-medium">
                  v{currentVersion} → v{latestVersion}
                </span>
                {publishedDate && <span>· {publishedDate}</span>}
                {assetSizeText && <span>· {assetSizeText}</span>}
              </div>
            </div>
            <span className="shrink-0 rounded-full bg-[#007AFF]/15 px-2 py-0.5 text-[10.5px] font-semibold text-[#007AFF] dark:bg-sky-400/20 dark:text-sky-300">
              NEW
            </span>
          </div>

          {availableUpdate?.releaseNotes?.trim() ? (
            <div className="max-h-36 overflow-y-auto rounded-2xl border border-black/[0.06] bg-black/[0.04] px-3 py-2.5 dark:border-white/[0.08] dark:bg-white/[0.06]">
              <MarkdownNotes content={availableUpdate.releaseNotes} compact />
            </div>
          ) : (
            <GlassPopoverDescription className="!mt-0">
              {t(
                "新版本包含功能优化与稳定性修复，推荐及时更新。",
                "Includes improvements and stability fixes. Recommended update."
              )}
            </GlassPopoverDescription>
          )}

          {updatingApp && (
            <div className="space-y-1.5 rounded-2xl border border-[#007AFF]/20 bg-[#007AFF]/[0.08] px-3 py-2.5">
              <div className="flex items-center justify-between gap-2 text-[11.5px] font-medium">
                <span className="truncate opacity-85">
                  {updateProgress?.message || t("正在下载更新包...", "Downloading update...")}
                </span>
                <span className="shrink-0 font-mono text-[#007AFF] dark:text-sky-300">
                  {percent}%
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/15">
                <div
                  className="h-full rounded-full bg-[#007AFF] transition-[width] duration-200 ease-out"
                  style={{ width: `${Math.max(4, percent)}%` }}
                />
              </div>
              {updateProgress && updateProgress.total > 0 && (
                <div className="flex justify-end font-mono text-[10.5px] opacity-65">
                  {formatFileSize(updateProgress.downloaded)} /{" "}
                  {formatFileSize(updateProgress.total)}
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center gap-1.5">
              <GlassPopoverClose variant="quiet" className="!h-8 !px-3 text-[12px]">
                {t("稍后", "Later")}
              </GlassPopoverClose>
              <GlassPopoverClose
                variant="quiet"
                onClick={onOpenUpdateSettings}
                className="!h-8 !px-2.5 text-[12px]"
              >
                <Settings2 className="size-3.5" />
                <span>{t("详情", "Details")}</span>
              </GlassPopoverClose>
            </div>

            <GlassPopoverClose
              variant="solid"
              closeOnClick={false}
              disabled={updatingApp}
              onClick={() => void onInstallUpdate()}
              className="!h-8 !px-3.5 text-[12px] !bg-[#007AFF] !text-white hover:!bg-[#0066D6]"
            >
              {updatingApp ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" />
                  <span>{t("更新中", "Updating")}</span>
                </>
              ) : (
                <>
                  <Download className="size-3.5" />
                  <span>{t("立即更新", "Update Now")}</span>
                </>
              )}
            </GlassPopoverClose>
          </div>
        </GlassPopoverContent>
      </GlassPopover>
    </div>
  );
};
