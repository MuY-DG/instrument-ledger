import React, { useEffect, useLayoutEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { motion } from "motion/react";
import { Copy, Minus, PanelLeft, Square, X } from "lucide-react";
import { isMacPlatform } from "@/components/AuthLockModals";
import { MorphTooltip } from "@/components/ui/MorphTooltip";
import { useI18n } from "@/lib/i18n";
import { SPRING_SNAPPY, SPRING_SMOOTH, TAP_SCALE_ICON } from "@/lib/motion";
import { isTauriEnvironment } from "@/lib/themeTransition";
import { cn } from "@/lib/utils";

interface WindowTitleBarProps {
  /** Keep only the window controls during initial onboarding */
  minimalDragOnly?: boolean;
  /** Hide interactive buttons (e.g., booting or locked) while keeping the top chrome height */
  hideActions?: boolean;
  blockActions?: boolean;
  workspaceTitle?: React.ReactNode;
  rightActions?: React.ReactNode;
  sidebarCollapsed?: boolean;
  sidebarWidth?: number;
  onToggleSidebar?: () => void;
  /** Effective WebView zoom factor so macOS traffic-light safe inset never overlaps icons */
  uiZoom?: number;
  /** Skip in Liquid Glass DOM snapshots while occluded by a fullscreen overlay */
  glassSkip?: boolean;
}

const TOPBAR_HEIGHT_PX = 38;
const ACTION_CLASS =
  "relative grid size-7 shrink-0 place-items-center rounded-lg text-zinc-500 transition-colors hover:bg-zinc-200/65 hover:text-zinc-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-white";

export function WindowActionButton({
  label,
  tooltip = label,
  disabled = false,
  tooltipDisabled = disabled,
  onClick,
  children,
}: {
  label: string;
  tooltip?: string;
  disabled?: boolean;
  tooltipDisabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <MorphTooltip placement="bottom" content={tooltip} disabled={tooltipDisabled}>
      <motion.button
        type="button"
        aria-label={label}
        disabled={disabled}
        whileTap={TAP_SCALE_ICON}
        transition={SPRING_SNAPPY}
        onClick={onClick}
        className={ACTION_CLASS}
      >
        {children}
      </motion.button>
    </MorphTooltip>
  );
}

export function isTauriMacDesktop(): boolean {
  return isTauriEnvironment() && isMacPlatform();
}

export const WindowTitleBar: React.FC<WindowTitleBarProps> = ({
  minimalDragOnly = false,
  hideActions = false,
  blockActions = false,
  workspaceTitle,
  rightActions,
  sidebarCollapsed = false,
  sidebarWidth = 0,
  onToggleSidebar,
  uiZoom = 1,
  glassSkip = false,
}) => {
  const { t } = useI18n();
  const [isMacDesktop] = useState(isTauriMacDesktop);
  const [isWindowsDesktop] = useState(
    () => isTauriEnvironment() && /Windows/i.test(navigator.userAgent)
  );
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const [windowFocused, setWindowFocused] = useState(true);
  const modKey = isMacPlatform() ? "⌘" : "Ctrl+";

  useEffect(() => {
    if (!isMacDesktop && !isWindowsDesktop) return;

    const appWindow = getCurrentWindow();
    if (isMacDesktop) appWindow.setTitleBarStyle("overlay").catch(() => {});

    let active = true;
    const syncWindowState = () => {
      appWindow
        .isFullscreen()
        .then((fs) => {
          if (active) setIsFullscreen(fs);
        })
        .catch(() => {});
      if (isWindowsDesktop) {
        appWindow
          .isMaximized()
          .then((maximized) => {
            if (active) setIsMaximized(maximized);
          })
          .catch(() => {});
      }
    };

    syncWindowState();

    const unlistenResize = appWindow.onResized(syncWindowState);
    const unlistenFocus = isMacDesktop ? appWindow.onFocusChanged(({ payload }) => {
      if (active) setWindowFocused(payload);
    }) : null;

    return () => {
      active = false;
      unlistenResize.then((fn) => fn()).catch(() => {});
      unlistenFocus?.then((fn) => fn()).catch(() => {});
    };
  }, [isMacDesktop, isWindowsDesktop]);

  const showWindowsControls = isWindowsDesktop && !isFullscreen;
  useLayoutEffect(() => {
    const safeTop = ((isMacDesktop && !isFullscreen) || showWindowsControls)
      ? `${TOPBAR_HEIGHT_PX}px`
      : "0px";
    const h = !minimalDragOnly || showWindowsControls ? `${TOPBAR_HEIGHT_PX}px` : "0px";
    document.documentElement.style.setProperty("--titlebar-h", h);
    document.documentElement.style.setProperty("--titlebar-safe-top", safeTop);
  }, [isMacDesktop, isFullscreen, minimalDragOnly, showWindowsControls]);

  if (minimalDragOnly && !showWindowsControls) {
    if (!isMacDesktop || isFullscreen) return null;
    return (
      <div
        data-tauri-drag-region
        className="fixed top-0 inset-x-0 h-[38px] z-[150] select-none no-print"
      />
    );
  }

  // Keep traffic-light clearance accurate on macOS across any WebView zoom level
  const safeZoom = Math.max(0.75, Math.min(1.5, uiZoom || 1));
  const leftPaddingPx =
    isMacDesktop && !isFullscreen ? Math.max(74, Math.ceil(78 / safeZoom)) : 12;
  const showAppActions = !hideActions && !minimalDragOnly;
  const sidebarControlWidth = showAppActions && onToggleSidebar
    ? Math.max(28, sidebarWidth - leftPaddingPx - 12)
    : 0;
  const workspaceTitleInset = Math.max(12, sidebarWidth + 24 - leftPaddingPx - sidebarControlWidth);
  const maximizeLabel = isMaximized ? t("还原窗口", "Restore Window") : t("最大化", "Maximize");

  return (
    <div
      role="banner"
      data-tauri-drag-region="deep"
      data-glass-skip={glassSkip ? "" : undefined}
      style={{ height: TOPBAR_HEIGHT_PX, paddingLeft: leftPaddingPx }}
      className="relative shrink-0 w-full flex items-center select-none no-print"
    >
      <motion.div
        initial={false}
        animate={{ width: sidebarControlWidth }}
        transition={SPRING_SMOOTH}
        className={cn(
          "relative z-30 flex shrink-0 items-center justify-end transition-opacity duration-150",
          isMacDesktop && !windowFocused && "opacity-75"
        )}
      >
        {showAppActions && onToggleSidebar && (
          <MorphTooltip
            placement="bottom"
            disabled={blockActions}
            content={
              sidebarCollapsed
                ? t(`展开侧边栏 (${modKey}B)`, `Expand Sidebar (${modKey}B)`)
                : t(`折叠侧边栏 (${modKey}B)`, `Collapse Sidebar (${modKey}B)`)
            }
          >
            <motion.button
              type="button"
              disabled={blockActions}
              whileTap={TAP_SCALE_ICON}
              transition={SPRING_SNAPPY}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={onToggleSidebar}
              aria-label={
                sidebarCollapsed
                  ? t("展开侧边栏", "Expand Sidebar")
                  : t("折叠侧边栏", "Collapse Sidebar")
              }
              aria-expanded={!sidebarCollapsed}
              aria-controls="ledger-sidebar"
              data-tauri-drag-region="false"
              className={ACTION_CLASS}
            >
              <PanelLeft className="h-[15px] w-[15px]" />
            </motion.button>
          </MorphTooltip>
        )}
      </motion.div>

      {showAppActions && workspaceTitle && (
        <motion.div
          initial={false}
          animate={{ marginLeft: workspaceTitleInset }}
          transition={SPRING_SMOOTH}
          className="flex min-w-0 items-center"
        >
          {workspaceTitle}
        </motion.div>
      )}

      {/* Keep blank window drag space above full-window dialog backdrops. */}
      <div
        className={cn(
          "relative flex-1 self-stretch",
          showWindowsControls ? "z-[125]" : "z-[110]"
        )}
      />
      {showAppActions && rightActions && (
        <div className={cn(
          "relative z-30 mr-2 flex shrink-0 items-center gap-1 transition-opacity duration-150",
          isMacDesktop && !windowFocused && "opacity-75"
        )}>
          {rightActions}
        </div>
      )}
      {showWindowsControls && (
        <div className={cn(
          "relative z-[125] flex shrink-0 items-center gap-0.5 px-1.5",
          showAppActions && rightActions && "before:mr-1.5 before:h-4 before:w-px before:bg-zinc-200/90 dark:before:bg-white/[0.1]"
        )} data-tauri-drag-region="false">
          {[
            {
              id: "minimize",
              label: t("最小化", "Minimize"),
              icon: <Minus className="size-3.5" strokeWidth={1.8} />,
              run: () => getCurrentWindow().minimize(),
            },
            {
              id: "maximize",
              label: maximizeLabel,
              icon: isMaximized
                ? <Copy className="size-3" strokeWidth={1.8} />
                : <Square className="size-3" strokeWidth={1.8} />,
              run: () => getCurrentWindow().toggleMaximize(),
            },
            {
              id: "close",
              label: t("关闭窗口", "Close Window"),
              icon: <X className="size-3.5" strokeWidth={1.8} />,
              run: () => getCurrentWindow().close(),
            },
          ].map(({ id, label, icon, run }) => (
            <button
              key={id}
              type="button"
              aria-label={label}
              title={label}
              onClick={() => void run().catch(console.error)}
              className={cn(
                "btn-tactile grid h-7 w-8 place-items-center rounded-lg text-zinc-500 dark:text-zinc-300",
                "focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500",
                id === "close"
                  ? "hover:bg-rose-500/12 hover:text-rose-700 dark:hover:bg-rose-500/20 dark:hover:text-rose-300"
                  : "hover:bg-zinc-200/65 hover:text-zinc-950 dark:hover:bg-white/10 dark:hover:text-white"
              )}
            >
              {icon}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
