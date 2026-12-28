import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion } from "motion/react";
import { FolderOpen, LogIn, LogOut, Send, Settings, UserRound } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { POPOVER_MOTION, SPRING_SNAPPY, TAP_SCALE_SUBTLE } from "@/lib/motion";
import { cn } from "@/lib/utils";

interface SidebarAccountMenuProps {
  collapsed: boolean;
  disabled: boolean;
  username?: string;
  avatarUrl: string;
  hasUpdate: boolean;
  onSettings: () => void;
  onOpenDataDir: () => void;
  onFeedback: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
}

export function SidebarAccountMenu({
  collapsed,
  disabled,
  username,
  avatarUrl,
  hasUpdate,
  onSettings,
  onOpenDataDir,
  onFeedback,
  onSignIn,
  onSignOut,
}: SidebarAccountMenuProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [failedAvatarUrl, setFailedAvatarUrl] = useState("");
  const [position, setPosition] = useState({ left: 12, bottom: 12 });
  const footerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const isAdmin = username !== undefined;
  const visible = open && !disabled;
  const accountLabel = username || t("未登陆 CALIBER", "Not signed in to CALIBER");
  const menuLabel = t("账号菜单", "Account menu");

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    const footer = footerRef.current;
    const menu = menuRef.current;
    if (!visible || !trigger || !footer || !menu) return;

    const positionMenu = () => {
      const gap = 8;
      const { left, top } = trigger.getBoundingClientRect();
      setPosition({
        left: Math.max(gap, Math.min(left, window.innerWidth - menu.offsetWidth - gap)),
        bottom: Math.max(gap, Math.min(window.innerHeight - top + gap, window.innerHeight - menu.offsetHeight - gap)),
      });
    };
    positionMenu();
    menu.focus();

    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(positionMenu);
    observer?.observe(trigger);
    observer?.observe(footer);
    observer?.observe(menu);
    window.addEventListener("resize", positionMenu);
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node &&
        !trigger.contains(event.target) &&
        !menuRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", dismissOutside, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", positionMenu);
      document.removeEventListener("pointerdown", dismissOutside, true);
    };
  }, [visible, collapsed]);

  const closeMenu = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  const items = [
    { label: t("设置", "Settings"), icon: Settings, run: onSettings },
    { label: t("打开数据目录", "Open Data Folder"), icon: FolderOpen, run: onOpenDataDir },
    { label: t("意见反馈", "Feedback"), icon: Send, run: onFeedback },
    isAdmin
      ? { label: t("退出登录", "Sign Out"), icon: LogOut, run: onSignOut }
      : { label: t("管理员登录", "Admin Sign In"), icon: LogIn, run: onSignIn },
  ];

  return (
    <div ref={footerRef} className="flex shrink-0 justify-center px-2.5 pb-1.5 pt-1">
      <motion.button
        ref={triggerRef}
        type="button"
        aria-label={`${menuLabel} · ${accountLabel}`}
        title={accountLabel}
        aria-haspopup="menu"
        aria-expanded={visible}
        aria-controls={visible ? menuId : undefined}
        disabled={disabled}
        whileTap={TAP_SCALE_SUBTLE}
        transition={SPRING_SNAPPY}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          setOpen(true);
        }}
        className={cn(
          "relative flex items-center rounded-lg text-left text-zinc-950 transition-colors enabled:hover:bg-zinc-200/65 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:text-zinc-100 dark:enabled:hover:bg-white/[0.08]",
          visible && "bg-zinc-200/65 dark:bg-white/[0.08]",
          collapsed ? "size-9 shrink-0 justify-center" : "h-11 w-full min-w-0 gap-2 px-1.5"
        )}
      >
        <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center overflow-hidden rounded-full bg-zinc-200 text-zinc-600 dark:bg-white/[0.11] dark:text-zinc-300">
          {avatarUrl && failedAvatarUrl !== avatarUrl ? (
            <img src={avatarUrl} alt="" className="size-full object-cover" onError={() => setFailedAvatarUrl(avatarUrl)} />
          ) : (
            <UserRound className="size-4" />
          )}
        </span>
        {!collapsed && (
          <span className="min-w-0 truncate text-sm">{accountLabel}</span>
        )}
        {hasUpdate && (
          <span aria-hidden="true" className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-sky-500" />
        )}
      </motion.button>
      {visible && createPortal(
        <motion.div
          {...POPOVER_MOTION}
          ref={menuRef}
          id={menuId}
          role="menu"
          tabIndex={-1}
          aria-label={menuLabel}
          style={{ ...position, transformOrigin: "bottom left" }}
          className="fixed z-[35] w-44 rounded-xl border border-zinc-200/90 bg-white p-1.5 text-sm shadow-modal-light outline-none dark:border-white/[0.12] dark:bg-[#16161b] dark:shadow-popover no-print"
          onKeyDown={(event) => {
            if (event.key === "Escape" || event.key === "Tab") {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
              }
              closeMenu();
              return;
            }
            const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
            const index = buttons.indexOf(event.target as HTMLButtonElement);
            switch (event.key) {
              case "ArrowDown": buttons[(index + 1) % buttons.length]?.focus(); break;
              case "ArrowUp": buttons[index < 0 ? buttons.length - 1 : (index - 1 + buttons.length) % buttons.length]?.focus(); break;
              case "Home": buttons[0]?.focus(); break;
              case "End": buttons.at(-1)?.focus(); break;
              default: return;
            }
            event.preventDefault();
          }}
        >
          {items.map(({ label, icon: Icon, run }) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              tabIndex={-1}
              onClick={() => {
                closeMenu();
                run();
              }}
              className="btn-tactile flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left font-medium text-zinc-700 outline-none hover:bg-zinc-100 focus-visible:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-white/[0.07] dark:focus-visible:bg-white/[0.07]"
            >
              <Icon className="size-3.5 shrink-0 text-zinc-500 dark:text-zinc-400" />
              <span className="flex-1">{label}</span>
            </button>
          ))}
        </motion.div>,
        document.body
      )}
    </div>
  );
}
