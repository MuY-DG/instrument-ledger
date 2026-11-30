import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion } from "motion/react";
import { ChevronUp, ExternalLink, LogIn, LogOut, MessageSquare, Settings, UserRound } from "lucide-react";
import { SilkFlowCanvas } from "@/components/ui/SilkFlowCanvas";
import { LIGHT_TONE_MESH_IDS, isGrainMeshId, type AccountBgId } from "@/lib/accountBackgrounds";
import { useI18n } from "@/lib/i18n";
import { POPOVER_MOTION, SPRING_SNAPPY, TAP_SCALE_SUBTLE } from "@/lib/motion";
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
  const [hovered, setHovered] = useState(false);
  const [position, setPosition] = useState({ left: 12, bottom: 12 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const isAdmin = username !== undefined;
  const visible = open && !disabled;
  const useSilk = isAdmin && isGrainMeshId(accountBg) && (!collapsed || !avatarUrl);
  const lightSilk = useSilk && LIGHT_TONE_MESH_IDS.has(accountBg);
  const name = username || t("访客", "Guest");
  const menuLabel = t("账号菜单", "Account menu");

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  useLayoutEffect(() => {
    if (!visible || !triggerRef.current) return;
    const trigger = triggerRef.current;
    const positionMenu = () => {
      const { left, top } = trigger.getBoundingClientRect();
      setPosition({
        left: Math.max(8, left),
        bottom: window.innerHeight - top + 8,
      });
    };
    positionMenu();
    menuRef.current?.focus();

    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(positionMenu);
    observer?.observe(trigger);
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
    <div className={cn(
      "flex shrink-0",
      collapsed ? "justify-center p-2" : "p-3"
    )}>
      <motion.button
        ref={triggerRef}
        type="button"
        aria-label={`${menuLabel} · ${name}`}
        aria-haspopup="menu"
        aria-expanded={visible}
        aria-controls={visible ? menuId : undefined}
        disabled={disabled}
        whileTap={TAP_SCALE_SUBTLE}
        transition={SPRING_SNAPPY}
        onHoverStart={() => setHovered(true)}
        onHoverEnd={() => setHovered(false)}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          setOpen(true);
        }}
        className={cn(
          "relative flex items-center overflow-hidden border text-left shadow-tactile transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500",
          collapsed ? "size-9 justify-center rounded-full" : "w-full gap-2 rounded-xl px-2.5 py-2",
          useSilk
            ? "border-black/10 text-white dark:border-white/15"
            : "border-zinc-200/85 bg-white text-zinc-900 hover:bg-zinc-100 dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-zinc-100 dark:hover:bg-white/[0.08]",
          useSilk && lightSilk && "text-zinc-950"
        )}
      >
        {useSilk && (
          <>
            <SilkFlowCanvas paletteId={accountBg} paused={disabled || !hovered} />
            <span className={cn(
              "pointer-events-none absolute inset-0 transition-opacity",
              lightSilk ? "bg-white/15" : "bg-white/10",
              hovered ? "opacity-100" : "opacity-0"
            )} />
          </>
        )}
        <span className={cn(
          "relative grid shrink-0 place-items-center overflow-hidden rounded-full text-[11px] font-semibold uppercase",
          collapsed ? "size-full" : "size-7",
          !avatarUrl && !useSilk && "bg-zinc-100 dark:bg-white/[0.07]",
          !collapsed && useSilk && (lightSilk ? "bg-white/50" : "bg-white/20")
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
            <span className="relative min-w-0 flex-1 truncate text-xs font-medium">{name}</span>
            <ChevronUp className={cn("relative size-3.5 shrink-0 opacity-65 transition-transform", visible && "rotate-180")} />
          </>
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
          style={position}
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
