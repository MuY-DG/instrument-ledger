import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion } from "motion/react";
import { ChevronUp, ExternalLink, LogIn, LogOut, MessageSquare, Settings, UserRound } from "lucide-react";
import { SilkFlowCanvas } from "@/components/ui/SilkFlowCanvas";
import { LIGHT_TONE_MESH_IDS, isGrainMeshId, type AccountBgId } from "@/lib/accountBackgrounds";
import { useI18n } from "@/lib/i18n";
import { POPOVER_MOTION } from "@/lib/motion";
import { cn } from "@/lib/utils";

interface SidebarAccountMenuProps {
  collapsed: boolean;
  disabled: boolean;
  username?: string;
  avatarUrl: string;
  accountBg: AccountBgId;
  hasUpdate: boolean;
  onSettings: () => void;
  onFeedback: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
}

export function SidebarAccountMenu({
  collapsed,
  disabled,
  username,
  avatarUrl,
  accountBg,
  hasUpdate,
  onSettings,
  onFeedback,
  onSignIn,
  onSignOut,
}: SidebarAccountMenuProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ left: 12, bottom: 12 });
  const footerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const isAdmin = username !== undefined;
  const visible = open && !disabled;
  const useSilk = isAdmin && isGrainMeshId(accountBg);
  const lightSilk = useSilk && LIGHT_TONE_MESH_IDS.has(accountBg);
  const name = username || t("访客", "Guest");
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
      const { right } = footer.getBoundingClientRect();
      const { top, height } = trigger.getBoundingClientRect();
      setPosition({
        left: Math.max(gap, Math.min(right + gap, window.innerWidth - menu.offsetWidth - gap)),
        bottom: Math.max(gap, Math.min(window.innerHeight - top - height / 2, window.innerHeight - menu.offsetHeight - gap)),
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
    { label: t("意见反馈", "Feedback"), icon: MessageSquare, run: onFeedback },
    isAdmin
      ? { label: t("退出登录", "Sign Out"), icon: LogOut, run: onSignOut }
      : { label: t("管理员登录", "Admin Sign In"), icon: LogIn, run: onSignIn },
  ];

  return (
    <div ref={footerRef} className="relative flex min-h-12 shrink-0 items-center justify-center overflow-hidden px-2.5 py-1">
      {isAdmin && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          {useSilk ? (
            <SilkFlowCanvas paletteId={accountBg} paused={disabled} />
          ) : (
            <div className="absolute inset-0 bg-gradient-to-br from-slate-100 via-indigo-100 to-sky-100 dark:from-[#161829] dark:via-[#17182a] dark:to-[#1b1730]">
              <div
                className="sidebar-account-grid absolute inset-0 bg-precision-grid-fine-light dark:bg-precision-grid-fine"
                data-paused={disabled}
              />
            </div>
          )}
        </div>
      )}
      <button
        ref={triggerRef}
        type="button"
        aria-label={`${menuLabel} · ${name}`}
        aria-haspopup="menu"
        aria-expanded={visible}
        aria-controls={visible ? menuId : undefined}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          setOpen(true);
        }}
        className={cn(
          "relative flex items-center text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500",
          collapsed ? "size-9 justify-center rounded-lg" : "min-h-10 w-full gap-2 rounded-xl py-1.5 pl-1 pr-2.5",
          useSilk
            ? lightSilk
              ? "text-zinc-950"
              : "text-white focus-visible:outline-white"
            : "text-zinc-900 dark:text-zinc-100",
          !isAdmin && "border border-zinc-200/85 bg-white shadow-tactile dark:border-white/[0.08] dark:bg-white/[0.04]"
        )}
      >
        <span className={cn(
          "grid size-7 shrink-0 place-items-center overflow-hidden rounded-full text-[11px] font-semibold uppercase",
          !avatarUrl && !useSilk && "bg-zinc-100 dark:bg-white/[0.07]",
          !avatarUrl && useSilk && (lightSilk ? "bg-white/50" : "bg-white/20")
        )}>
          {avatarUrl ? (
            <img src={avatarUrl} alt="" className="size-full object-cover" />
          ) : isAdmin ? (
            name.slice(0, 1)
          ) : (
            <UserRound className="size-4" />
          )}
        </span>
        {!collapsed && (
          <>
            <span className={cn(
              "ml-4 min-w-0 flex-1 truncate text-sm font-semibold",
              useSilk && !lightSilk && "[text-shadow:0_1px_2px_#000d,0_0_1px_#000d]"
            )}>{name}</span>
            <ChevronUp className={cn("size-3.5 shrink-0", useSilk && !lightSilk && "drop-shadow-[0_1px_1px_#000c]", visible && "rotate-180")} />
          </>
        )}
        {hasUpdate && (
          <span aria-hidden="true" className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-sky-500" />
        )}
      </button>
      {visible && createPortal(
        <motion.div
          {...POPOVER_MOTION}
          ref={menuRef}
          id={menuId}
          role="menu"
          tabIndex={-1}
          aria-label={menuLabel}
          style={{ ...position, transformOrigin: "bottom left" }}
          className="fixed z-[35] w-48 rounded-xl border border-zinc-200/90 bg-white p-1.5 text-xs shadow-modal-light outline-none dark:border-white/[0.12] dark:bg-[#16161b] dark:shadow-popover no-print"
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
          {items.map(({ label, icon: Icon, run }, index) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              tabIndex={-1}
              onClick={() => {
                closeMenu();
                run();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left font-medium text-zinc-700 outline-none hover:bg-zinc-100 focus-visible:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-white/[0.07] dark:focus-visible:bg-white/[0.07]"
            >
              <Icon className="size-3.5 shrink-0 text-zinc-500 dark:text-zinc-400" />
              <span className="flex-1">{label}</span>
              {index === 1 && <ExternalLink className="size-3 text-zinc-400" />}
            </button>
          ))}
        </motion.div>,
        document.body
      )}
    </div>
  );
}
