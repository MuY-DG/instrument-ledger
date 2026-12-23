import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { listen } from "@tauri-apps/api/event";
import { save } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { AnimatePresence, motion } from "motion/react";
import {
  GlassToast,
  GlassToastAction,
  GlassToastClose,
  GlassToastDescription,
  GlassToastTitle,
  GlassToaster,
  toast,
  type GlassToastData,
} from "@/components/liquid-glass";
import {
  ArrowUpDown,
  CalendarClock,
  Check,
  ChevronDown,
  Cloud,
  Download,
  Eye,
  FileSpreadsheet,
  Gauge,
  Layers,
  LayoutGrid,
  Loader2,
  Lock,
  LogIn,
  Plus,
  Printer,
  Search,
  SlidersHorizontal,
  Upload,
  Wrench,
  X,
} from "lucide-react";
import { api, clearMediaCache } from "@/lib/api";
import { exportJsskExcel, uint8ArrayToBase64 } from "@/lib/excel";
import {
  buildInstrumentStatusMap,
  getTodayStr,
  summarizeExpiryAlerts,
} from "@/lib/status";
import {
  DEFAULT_WARNING_THRESHOLDS,
  getMaxWarningDays,
  getThresholdVisuals,
  sortThresholdsDesc,
} from "@/lib/thresholdColors";
import { cn } from "@/lib/utils";
import { OnboardingSetup, type OnboardingIntroStyle } from "@/components/OnboardingSetup";
import { RecoveryCodesModal } from "@/components/RecoveryCodesModal";
import { UpdateTitleBarPopover } from "@/components/UpdateTitleBarPopover";
import { VirtualInstrumentTable } from "@/components/VirtualInstrumentTable";
import type { TableHeaderFilterContext } from "@/components/TableColumnFilter";
import {
  DEFAULT_TABLE_COLUMN_FILTERS,
  hasActiveTableColumnFilters,
  matchesInstrumentFilters,
  sortInstruments,
} from "@/lib/tableFilters";
import { BatchActionBar } from "@/components/BatchActionBar";
import { BatchEditModal } from "@/components/BatchEditModal";
import {
  DEFAULT_PAGE_SIZE,
  TablePagination,
  parseStoredPageSize,
  type PageSizeOption,
} from "@/components/TablePagination";
import { ImageLightbox } from "@/components/ImageLightbox";
import { ReportModal } from "@/components/ReportModal";
import { InstrumentDrawer } from "@/components/InstrumentDrawer";
import {
  AdminLoginModal,
  AppLockOverlay,
  AppLockSetupModal,
  CloseActionPromptModal,
  MandatoryTotpOverlay,
} from "@/components/AuthLockModals";
import {
  RemoteLockOverlay,
  RemoteLockReadonlyBanner,
} from "@/components/RemoteLockOverlay";
import { SettingsModal, type SettingsTab } from "@/components/SettingsModal";
import { ImportModal } from "@/components/ImportModal";
import { PrintLedgerView } from "@/components/PrintLedgerView";
import { CommandPalette } from "@/components/CommandPalette";
import { SyncBannerToast, SyncConflictModal } from "@/components/SyncOverlay";
import { ExpiryAlertModal } from "@/components/ExpiryAlertModal";
import { ConfirmDialogHost, confirmDialog } from "@/components/ConfirmDialog";
import { InfoTip } from "@/components/InfoTip";
import {
  EASE_PRECISION,
  POPOVER_MOTION,
  SPRING_SMOOTH,
  SPRING_SNAPPY,
  TAP_SCALE,
  TAP_SCALE_SUBTLE,
} from "@/lib/motion";
import { SlidingNumber } from "@/components/ui/MotionPrimitives";
import { PrecisionSelect, SearchField } from "@/components/ui/FormControls";
import { SidebarAccountMenu } from "@/components/SidebarAccountMenu";
import { ComplianceIndicator } from "@/components/ComplianceIndicator";
import sidebarBrandMark from "@/assets/sidebar-brand.png";
import {
  InteractiveSwallowLogo,
  type InteractiveSwallowHandle,
} from "@/components/ui/InteractiveSwallowLogo";
import {
  MorphTooltip,
  MorphTooltipProvider,
} from "@/components/ui/MorphTooltip";
import {
  AnimatedBellIcon,
  useActionStatus,
} from "@/components/ui/InteractiveControls";
import {
  loadAccountBg,
  saveAccountBg,
  type AccountBgId,
} from "@/lib/accountBackgrounds";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  getSystemTheme,
  isTauriEnvironment,
  resolveEffectiveTheme,
  runThemeTransition,
  syncNativeWindowTheme,
  THEME_STORAGE_KEY,
  type ThemeMode,
  type ThemePreference,
} from "@/lib/themeTransition";
import { ThemeStatusCapsule, ThemeSwitcherButton } from "@/components/ui/ThemeSwitcherButton";
import { WindowActionButton, WindowTitleBar } from "@/components/ui/WindowTitleBar";
import {
  I18nProvider,
  getStoredUiLanguage,
  resolveLocale,
  saveStoredUiLanguage,
} from "@/lib/i18n";
import {
  applyUiZoom,
  clampUiScale,
  getStoredUiScalePref,
  saveStoredUiScalePref,
  watchAutoUiScale,
} from "@/lib/uiScale";
import { parseSidebarNavConfig } from "@/lib/sidebarConfig";
import { WorkbenchShell } from "@/workbench/WorkbenchShell";
import { WORKBENCH_TOOLS } from "@/workbench/registry";
import { wipeAllWorkbenchBrowserState } from "@/workbench/tools/pdf-balloon/core/drafts";
import type { WorkbenchIncomingFile } from "@/workbench/types";
import type {
  AppSettings,
  AppearancePreferencesInput,
  AuthStatus,
  CalibrationStatus,
  CategoryTab,
  ExpiryFilter,
  Instrument,
  RemoteLockStatus,
  ResetAppResult,
  SortMode,
  StatusFilter,
  SyncActionResult,
  SyncConfigView,
  SyncProgressEvent,
  SyncStatusResult,
  TableColumnFilters,
  UiLanguage,
  UiScaleMode,
  UpdateCheckResult,
  UpdateDownloadProgress,
} from "@/types";

const DEFAULT_SETTINGS: AppSettings = {
  adminUsername: "",
  adminTitle: "系统管理员",
  adminAvatarPath: "",
  warningDays: 60,
  warningThresholds: DEFAULT_WARNING_THRESHOLDS,
  alertPopupEnabled: true,
  alertPopupFrequency: "every_open",
  alertPopupIntervalHours: 4,
  autoLockMinutes: 0,
  closeBehavior: "ask",
  showTrayIcon: true,
  uiLanguage: "system",
  uiScaleMode: "auto",
  uiScale: 1.0,
  appIconId: "default",
  customAppIcons: [],
  compactToolbar: true,
  showImportButton: false,
  sidebarNavConfig: "",
  keepAdminSession: true,
  adminSessionDays: 7,
  appLockEnabled: false,
  appLockPinLength: 0,
  lockOnHide: false,
  lockOnStartup: false,
  docCode: "JSSK-MPR-170",
  docVersion: "A",
  docTitle: "监视与测量管理台账",
  docSubtitle:
    "The management record and plan of monitoring and measuring equipment",
  weeklyNotice: "定期核查监视与测量设备校准有效期，确保量值溯源准确可靠",
  autoCheckUpdates: true,
  githubRepo: "",
  updateProxyUrl: "",
  companyLogoPath: "",
  workbenchCacheLimitMb: 1024,
  backupIncludePhotos: true,
  backupIncludeReports: true,
  backupIncludeSettings: true,
  backupIncludeWorkbench: false,
};

const PAGE_SIZE_KEY = "instrument_ledger_page_size";
const SIDEBAR_COLLAPSED_KEY = "instrument_ledger_sidebar_collapsed";
const ALERT_MUTED_DATE_KEY = "instrument_ledger_alert_muted_date";
const ALERT_LAST_SHOWN_DATE_KEY = "instrument_ledger_alert_last_shown_date";
const ALERT_LAST_SHOWN_TS_KEY = "instrument_ledger_alert_last_shown_ts";
const SESSION_ROUTE_KEY = "instrument_ledger_session_route_v1";

interface PersistedSessionRoute {
  workspace: "ledger" | "workbench";
  toolId: string | null;
  mountedTools: string[];
  immersive: boolean;
}

function loadInitialSessionRoute(): PersistedSessionRoute {
  const fallback: PersistedSessionRoute = {
    workspace: "ledger",
    toolId: null,
    mountedTools: [],
    immersive: false,
  };
  try {
    const raw = window.sessionStorage.getItem(SESSION_ROUTE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedSessionRoute>;
    const readyIds = new Set(
      WORKBENCH_TOOLS.filter((t) => t.status === "ready").map((t) => t.id)
    );
    const mountedTools = Array.isArray(parsed.mountedTools)
      ? Array.from(
          new Set(
            parsed.mountedTools.filter(
              (id): id is string => typeof id === "string" && readyIds.has(id)
            )
          )
        )
      : [];
    const toolId =
      typeof parsed.toolId === "string" && readyIds.has(parsed.toolId)
        ? parsed.toolId
        : null;
    if (toolId && !mountedTools.includes(toolId)) {
      mountedTools.push(toolId);
    }
    const workspace = parsed.workspace === "workbench" ? "workbench" : "ledger";
    const immersive =
      workspace === "workbench" && Boolean(toolId) && Boolean(parsed.immersive);
    return { workspace, toolId, mountedTools, immersive };
  } catch {
    return fallback;
  }
}

function readStorage(key: string): string {
  try {
    return window.localStorage.getItem(key) || "";
  } catch {
    return "";
  }
}

function writeStorage(key: string, value: string) {
  try {
    if (value) window.localStorage.setItem(key, value);
    else window.localStorage.removeItem(key);
  } catch {
    // ignore storage access issues
  }
}

function loadInitialThemePreference(): ThemePreference {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "dark" || saved === "light" || saved === "system") {
      return saved;
    }
  } catch {
    // ignore storage access issues
  }
  return "system";
}

type AppToastData =
  | {
      kind: "account";
      username: string;
      avatarUrl?: string;
      badge?: string;
    }
  | {
      kind: "brand";
      badge?: string;
    };

function AppCustomToast({ item }: { item: GlassToastData }) {
  const data = item.data as AppToastData | undefined;

  if (data?.kind === "account") {
    const initial = (data.username || "A").slice(0, 1).toUpperCase();
    const avatar = data.avatarUrl ? (
      <img
        src={data.avatarUrl}
        alt={data.username}
        className="size-9 shrink-0 rounded-full object-cover ring-1 ring-black/10 dark:ring-white/20"
      />
    ) : (
      <div className="size-9 shrink-0 rounded-full bg-zinc-900 dark:bg-white text-white dark:text-zinc-950 flex items-center justify-center text-xs font-semibold shadow-sm">
        {initial}
      </div>
    );
    return (
      <GlassToast icon={avatar}>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5 py-0.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <GlassToastTitle className="truncate" />
            {data.badge && (
              <span className="shrink-0 rounded-full bg-black/[0.08] dark:bg-white/[0.14] px-1.5 py-0.5 text-[10px] font-medium leading-none">
                {data.badge}
              </span>
            )}
          </div>
          <GlassToastDescription />
        </div>
        {item.cancel && (
          <GlassToastClose action={item.cancel.onCancel}>
            {item.cancel.label}
          </GlassToastClose>
        )}
        <GlassToastAction />
      </GlassToast>
    );
  }

  if (data?.kind === "brand") {
    const brandIcon = (
      <div className="size-8 shrink-0 rounded-xl bg-black/[0.06] dark:bg-white/[0.1] flex items-center justify-center">
        <img
          src={sidebarBrandMark}
          alt=""
          className="size-4.5 object-contain dark:invert"
        />
      </div>
    );
    return (
      <GlassToast icon={brandIcon}>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5 py-0.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <GlassToastTitle className="truncate" />
            {data.badge && (
              <span className="shrink-0 rounded-full bg-black/[0.08] dark:bg-white/[0.14] px-1.5 py-0.5 text-[10px] font-medium leading-none">
                {data.badge}
              </span>
            )}
          </div>
          <GlassToastDescription />
        </div>
        {item.cancel && (
          <GlassToastClose action={item.cancel.onCancel}>
            {item.cancel.label}
          </GlassToastClose>
        )}
        <GlassToastAction />
      </GlassToast>
    );
  }

  return (
    <GlassToast icon={item.icon}>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 py-0.5">
        <GlassToastTitle />
        <GlassToastDescription />
      </div>
      {item.cancel && (
        <GlassToastClose action={item.cancel.onCancel}>
          {item.cancel.label}
        </GlassToastClose>
      )}
      <GlassToastAction />
    </GlassToast>
  );
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [instruments, setInstruments] = useState<Instrument[]>([]);
  const [instrumentsLoaded, setInstrumentsLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [persistedSettings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [pendingAppearancePatches, setPendingAppearancePatches] = useState<AppearancePreferencesInput[]>([]);
  const appearanceWriteQueue = useRef<Promise<AppSettings | null>>(Promise.resolve(null));
  const settings = useMemo(
    () => pendingAppearancePatches.reduce<AppSettings>(
      (current, patch) => ({ ...current, ...patch }),
      persistedSettings
    ),
    [persistedSettings, pendingAppearancePatches]
  );
  const [logoDataUrl, setLogoDataUrl] = useState("");
  const [avatarDataUrl, setAvatarDataUrl] = useState("");
  const [auth, setAuth] = useState<AuthStatus>({
    isInitialized: true,
    isAdmin: false,
    username: "",
    isLocked: false,
    appLockEnabled: false,
    appLockPinLength: 0,
    adminSessionExpiresAt: null,
    totpEnabled: false,
    recoveryCodesRemaining: 0,
    totpKeyStorage: "",
    authLockedUntil: null,
    mandatoryTotpRequired: false,
  });
  const authRef = useRef(auth);
  authRef.current = auth;
  const [remoteLock, setRemoteLock] = useState<RemoteLockStatus | null>(null);
  const remoteLockRef = useRef<RemoteLockStatus | null>(null);
  remoteLockRef.current = remoteLock;

  // Theme (Default: Follow System -> Light -> Dark) & Collapsible Sidebar
  const [themePreference, setThemePreference] = useState<ThemePreference>(
    loadInitialThemePreference
  );
  const [systemTheme, setSystemTheme] = useState<ThemeMode>(getSystemTheme);
  const [themeCapsuleVisible, setThemeCapsuleVisible] = useState(false);
  const themeCapsuleDelayRef = useRef<number | null>(null);
  const themeCapsuleHideRef = useRef<number | null>(null);
  const theme: ThemeMode = resolveEffectiveTheme(themePreference, systemTheme);
  const themeRef = useRef<ThemeMode>(theme);
  themeRef.current = theme;
  const themePreferenceRef = useRef<ThemePreference>(themePreference);
  themePreferenceRef.current = themePreference;
  const systemThemeRef = useRef<ThemeMode>(systemTheme);
  systemThemeRef.current = systemTheme;
  const themeToggleBtnRef = useRef<HTMLButtonElement | null>(null);
  const themeSelectionRevision = useRef(0);
  const [accountBg, setAccountBg] = useState<AccountBgId>(loadAccountBg);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    () => readStorage(SIDEBAR_COLLAPSED_KEY) === "1"
  );
  const sidebarLogoRef = useRef<InteractiveSwallowHandle | null>(null);

  // Language & Adaptive UI Scale (restored immediately from localStorage, then synced with SQLite)
  const [uiLanguage, setUiLanguage] = useState<UiLanguage>(getStoredUiLanguage);
  const [uiScaleMode, setUiScaleMode] = useState<UiScaleMode>(
    () => getStoredUiScalePref().mode
  );
  const [uiScaleManual, setUiScaleManual] = useState<number>(
    () => getStoredUiScalePref().scale
  );
  const [autoUiZoom, setAutoUiZoom] = useState<number | null>(null);
  const uiZoomTarget = uiScaleMode === "auto" ? autoUiZoom : uiScaleManual;
  const effectiveUiZoom = uiZoomTarget ?? 1.0;

  const locale = resolveLocale(uiLanguage);
  const isEn = locale === "en";
  const t = useCallback(
    (zh: string, en: string) => (locale === "en" ? en : zh),
    [locale]
  );

  useEffect(() => watchAutoUiScale(setAutoUiZoom), []);

  useEffect(() => {
    saveStoredUiScalePref({ mode: uiScaleMode, scale: uiScaleManual });
  }, [uiScaleMode, uiScaleManual]);

  useEffect(() => {
    if (uiZoomTarget !== null) void applyUiZoom(uiZoomTarget);
  }, [uiZoomTarget]);

  const handleAccountBgChange = useCallback((next: AccountBgId) => {
    setAccountBg(next);
    saveAccountBg(next);
  }, []);
  const [bellHovered, setBellHovered] = useState(false);
  const {
    status: exportStatus,
    setStatus: setExportStatus,
    setTransientSuccess: setExportSuccess,
  } = useActionStatus(1600);

  const toggleSidebar = useCallback(() => {
    setWorkbenchImmersive((imm) => {
      if (imm) return false;
      setSidebarCollapsed((prev) => {
        const next = !prev;
        writeStorage(SIDEBAR_COLLAPSED_KEY, next ? "1" : "");
        return next;
      });
      return false;
    });
  }, []);

  // Navigation & Filters (restore in-session route across reloads so user stays in place)
  const [initialRoute] = useState<PersistedSessionRoute>(loadInitialSessionRoute);
  const [activeWorkspace, setActiveWorkspace] = useState<"ledger" | "workbench">(
    initialRoute.workspace
  );
  const [activeWorkbenchToolId, setActiveWorkbenchToolId] = useState<string | null>(
    initialRoute.toolId
  );
  const [mountedWorkbenchTools, setMountedWorkbenchTools] = useState<string[]>(
    initialRoute.mountedTools
  );
  const [workbenchImmersive, setWorkbenchImmersive] = useState(
    initialRoute.immersive
  );
  const [workbenchIncomingFiles, setWorkbenchIncomingFiles] = useState<
    Record<string, WorkbenchIncomingFile | null>
  >({});

  useEffect(() => {
    try {
      const payload: PersistedSessionRoute = {
        workspace: activeWorkspace,
        toolId: activeWorkbenchToolId,
        mountedTools: mountedWorkbenchTools,
        immersive: workbenchImmersive,
      };
      window.sessionStorage.setItem(SESSION_ROUTE_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage access issues
    }
  }, [
    activeWorkspace,
    activeWorkbenchToolId,
    mountedWorkbenchTools,
    workbenchImmersive,
  ]);

  const [activeTab, setActiveTab] = useState<CategoryTab>("gauge");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [expiryFilter, setExpiryFilter] = useState<ExpiryFilter>("all");
  const [calTypeFilter, setCalTypeFilter] = useState("all");
  const [columnFilters, setColumnFilters] = useState<TableColumnFilters>(
    DEFAULT_TABLE_COLUMN_FILTERS
  );
  const [sortMode, setSortMode] = useState<SortMode>("seq");
  const [searchQuery, setSearchQuery] = useState("");
  const [pageSize, setPageSize] = useState<PageSizeOption>(() =>
    parseStoredPageSize(readStorage(PAGE_SIZE_KEY))
  );
  const [currentPage, setCurrentPage] = useState(1);

  // Modals / Drawers / Overlays
  const [commandOpen, setCommandOpen] = useState(false);
  const [alertModalOpen, setAlertModalOpen] = useState(false);
  const [mutedToday, setMutedToday] = useState<boolean>(
    () => readStorage(ALERT_MUTED_DATE_KEY) === getTodayStr()
  );
  const startupAlertCheckedRef = useRef(false);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerMode, setDrawerMode] = useState<"create" | "edit" | "view">("view");
  const [editingInstrument, setEditingInstrument] = useState<Instrument | null>(null);

  const [lightboxState, setLightboxState] = useState<{
    photoPath: string;
    title: string;
    subtitle: string;
  } | null>(null);

  const [reportInstrument, setReportInstrument] = useState<Instrument | null>(null);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab>("appearance");
  const [onboardingPreviewStyle, setOnboardingPreviewStyle] = useState<OnboardingIntroStyle | null>(null);
  const onboardingPreviewOpen = onboardingPreviewStyle !== null;
  const [appLockSetupState, setAppLockSetupState] = useState<{
    open: boolean;
    mode: "enable" | "change";
    lockAfterSave: boolean;
  }>({ open: false, mode: "enable", lockAfterSave: false });
  const [closePromptOpen, setClosePromptOpen] = useState(false);
  const [windowFocusNonce, setWindowFocusNonce] = useState(0);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [printMounted, setPrintMounted] = useState(false);
  const [printOverrideItems, setPrintOverrideItems] = useState<Instrument[] | null>(
    null
  );

  // Multi-row selection & batch operations state
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const lastSelectedIdRef = useRef<number | null>(null);
  const [batchEditOpen, setBatchEditOpen] = useState(false);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [batchExporting, setBatchExporting] = useState(false);

  // Mount PrintLedgerView strictly on demand (eliminates hundreds of hidden DOM nodes)
  useEffect(() => {
    const onBeforePrint = () => setPrintMounted(true);
    const onAfterPrint = () => {
      setPrintMounted(false);
      setPrintOverrideItems(null);
    };
    window.addEventListener("beforeprint", onBeforePrint);
    window.addEventListener("afterprint", onAfterPrint);
    return () => {
      window.removeEventListener("beforeprint", onBeforePrint);
      window.removeEventListener("afterprint", onAfterPrint);
    };
  }, []);

  // Silent startup & in-app auto-updater state
  const [availableUpdate, setAvailableUpdate] = useState<UpdateCheckResult | null>(null);
  const [updatingApp, setUpdatingApp] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<UpdateDownloadProgress | null>(null);
  const startupUpdateCheckedRef = useRef(false);
  const manualUpdateResultRef = useRef(0);

  // One-time recovery codes modal shown right after first-launch TOTP binding sweep completes
  const [onboardingRecoveryCodes, setOnboardingRecoveryCodes] = useState<string[] | null>(null);
  const recoveryModalTimerRef = useRef<number | null>(null);
  const onboardingPostSweepTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (recoveryModalTimerRef.current !== null) {
        window.clearTimeout(recoveryModalTimerRef.current);
      }
      if (onboardingPostSweepTimerRef.current !== null) {
        window.clearTimeout(onboardingPostSweepTimerRef.current);
      }
    };
  }, []);

  // S3-compatible cloud sync state (manual button + startup check)
  const [syncConfig, setSyncConfig] = useState<SyncConfigView | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatusResult | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState<SyncProgressEvent | null>(null);
  const [syncBannerOpen, setSyncBannerOpen] = useState(false);
  const [syncConflictOpen, setSyncConflictOpen] = useState(false);
  const startupSyncCheckedRef = useRef(false);

  // Sync resolved theme to <html> synchronously before browser paint / View Transition capture
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", theme === "dark");
    root.style.colorScheme = theme;
  }, [theme]);

  const flashThemeCapsule = useCallback((delayMs = 0) => {
    if (themeCapsuleDelayRef.current !== null) {
      window.clearTimeout(themeCapsuleDelayRef.current);
      themeCapsuleDelayRef.current = null;
    }
    if (themeCapsuleHideRef.current !== null) {
      window.clearTimeout(themeCapsuleHideRef.current);
      themeCapsuleHideRef.current = null;
    }

    const reveal = () => {
      setThemeCapsuleVisible(true);
      themeCapsuleHideRef.current = window.setTimeout(() => {
        setThemeCapsuleVisible(false);
        themeCapsuleHideRef.current = null;
      }, 1750);
    };

    if (delayMs > 0) {
      themeCapsuleDelayRef.current = window.setTimeout(() => {
        themeCapsuleDelayRef.current = null;
        reveal();
      }, delayMs);
    } else {
      reveal();
    }
  }, []);

  useEffect(() => {
    return () => {
      if (themeCapsuleDelayRef.current !== null) {
        window.clearTimeout(themeCapsuleDelayRef.current);
      }
      if (themeCapsuleHideRef.current !== null) {
        window.clearTimeout(themeCapsuleHideRef.current);
      }
    };
  }, []);

  // Persist preference & sync native OS window appearance
  useEffect(() => {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, themePreference);
    } catch {
      // ignore
    }
    syncNativeWindowTheme(themePreference);
  }, [themePreference]);

  // Ensure initial OS theme is synced accurately in Tauri when starting in "system" mode
  useEffect(() => {
    if (!isTauriEnvironment() || themePreferenceRef.current !== "system") return;
    const win = getCurrentWindow();
    win
      .setTheme(null)
      .then(() => win.theme())
      .then((osTheme) => {
        if (
          themePreferenceRef.current === "system" &&
          (osTheme === "dark" || osTheme === "light")
        ) {
          systemThemeRef.current = osTheme;
          setSystemTheme(osTheme);
        }
      })
      .catch(() => {});
  }, []);

  // Watch live OS appearance changes when in "system" (follow system) mode
  useEffect(() => {
    const applyLiveSystemTheme = (nextSys: ThemeMode) => {
      if (themePreferenceRef.current !== "system") return;
      if (systemThemeRef.current === nextSys && themeRef.current === nextSys) {
        return;
      }
      const willSweep = themeRef.current !== nextSys;
      systemThemeRef.current = nextSys;
      runThemeTransition({
        currentTheme: themeRef.current,
        nextTheme: nextSys,
        applyTheme: () => {
          themeRef.current = nextSys;
          setSystemTheme(nextSys);
        },
        triggerEl: themeToggleBtnRef.current,
      });
      flashThemeCapsule(willSweep ? 85 : 0);
    };

    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    const onMediaChange = (ev: MediaQueryListEvent) => {
      applyLiveSystemTheme(ev.matches ? "dark" : "light");
    };
    mq?.addEventListener?.("change", onMediaChange);

    let unlistenTauriTheme: (() => void) | null = null;
    if (isTauriEnvironment()) {
      getCurrentWindow()
        .onThemeChanged(({ payload }) => {
          if (payload === "dark" || payload === "light") {
            applyLiveSystemTheme(payload);
          }
        })
        .then((fn) => {
          unlistenTauriTheme = fn;
        })
        .catch(() => {});
    }

    return () => {
      mq?.removeEventListener?.("change", onMediaChange);
      unlistenTauriTheme?.();
    };
  }, [flashThemeCapsule]);

  const handleSelectThemePreference = useCallback(
    (nextPref: ThemePreference, triggerEl?: HTMLElement | null) => {
      const originEl = triggerEl ?? themeToggleBtnRef.current;
      const revision = ++themeSelectionRevision.current;

      if (nextPref === "system" && isTauriEnvironment()) {
        // Clear any explicit NSWindow appearance override first so OS theme is read accurately
        const win = getCurrentWindow();
        win
          .setTheme(null)
          .then(() => win.theme())
          .then((osTheme) => {
            if (revision !== themeSelectionRevision.current) return;
            const realSys: ThemeMode =
              osTheme === "dark" || osTheme === "light"
                ? osTheme
                : getSystemTheme();
            const willSweep = themeRef.current !== realSys;
            systemThemeRef.current = realSys;
            themePreferenceRef.current = "system";
            runThemeTransition({
              currentTheme: themeRef.current,
              nextTheme: realSys,
              applyTheme: () => {
                themeRef.current = realSys;
                setSystemTheme(realSys);
                setThemePreference("system");
              },
              triggerEl: originEl,
            });
            flashThemeCapsule(willSweep ? 85 : 0);
          })
          .catch(() => {
            if (revision !== themeSelectionRevision.current) return;
            const fallbackSys = getSystemTheme();
            const willSweep = themeRef.current !== fallbackSys;
            systemThemeRef.current = fallbackSys;
            themePreferenceRef.current = "system";
            runThemeTransition({
              currentTheme: themeRef.current,
              nextTheme: fallbackSys,
              applyTheme: () => {
                themeRef.current = fallbackSys;
                setSystemTheme(fallbackSys);
                setThemePreference("system");
              },
              triggerEl: originEl,
            });
            flashThemeCapsule(willSweep ? 85 : 0);
          });
        return;
      }

      const nextResolved: ThemeMode =
        nextPref === "system" ? getSystemTheme() : nextPref;
      const willSweep = themeRef.current !== nextResolved;
      if (nextPref === "system") {
        systemThemeRef.current = nextResolved;
      }
      themePreferenceRef.current = nextPref;

      runThemeTransition({
        currentTheme: themeRef.current,
        nextTheme: nextResolved,
        applyTheme: () => {
          themeRef.current = nextResolved;
          if (nextPref === "system") {
            setSystemTheme(nextResolved);
          }
          setThemePreference(nextPref);
        },
        triggerEl: originEl,
      });
      flashThemeCapsule(willSweep ? 85 : 0);
    },
    [flashThemeCapsule]
  );

  const handleCycleTheme = useCallback(
    (triggerEl?: HTMLElement | null) => {
      handleSelectThemePreference(themeRef.current === "dark" ? "light" : "dark", triggerEl);
    },
    [handleSelectThemePreference]
  );

  const notify = useCallback(
    (message: string, type: "success" | "error" | "info" | "warning" = "success") => {
      if (type === "error") {
        toast.error(message);
      } else if (type === "warning") {
        toast.warning(message);
      } else if (type === "info") {
        toast.info(message);
      } else {
        toast.success(message);
      }
    },
    []
  );

  const refreshAll = useCallback(async () => {
    try {
      const [rlSt, authSt] = await Promise.all([
        api.getRemoteLockStatus().catch(() => null),
        api.getAuthStatus(),
      ]);
      if (rlSt) {
        setRemoteLock(rlSt);
      }
      setAuth(authSt);
      if (rlSt?.isBlocking || authSt.mandatoryTotpRequired) {
        return;
      }
      const cfg = await api.getSettings();
      setSettings(cfg);
      setUiLanguage(cfg.uiLanguage || "system");
      saveStoredUiLanguage(cfg.uiLanguage || "system");
      setUiScaleMode(cfg.uiScaleMode || "auto");
      setUiScaleManual(clampUiScale(cfg.uiScale || 1.0));
      saveStoredUiScalePref({
        mode: cfg.uiScaleMode || "auto",
        scale: clampUiScale(cfg.uiScale || 1.0),
      });
      if (cfg.companyLogoPath) {
        api
          .getStoredImageDataUrl(cfg.companyLogoPath)
          .then(setLogoDataUrl)
          .catch(() => setLogoDataUrl(""));
      } else {
        setLogoDataUrl("");
      }
      if (cfg.adminAvatarPath) {
        api
          .getStoredImageDataUrl(cfg.adminAvatarPath)
          .then(setAvatarDataUrl)
          .catch(() => setAvatarDataUrl(""));
      } else {
        setAvatarDataUrl("");
      }
      if (authSt.isInitialized && !authSt.isLocked) {
        const list = await api.listInstruments();
        setInstruments(list);
        setInstrumentsLoaded(true);
        api
          .getSyncConfig()
          .then(setSyncConfig)
          .catch(() => {});
      }
    } catch (err) {
      notify(`加载数据失败：${String(err)}`, "error");
    } finally {
      setLoading(false);
      setBooting(false);
    }
  }, [notify]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  // Reload logo when companyLogoPath changes
  useEffect(() => {
    if (settings.companyLogoPath) {
      api
        .getStoredImageDataUrl(settings.companyLogoPath)
        .then(setLogoDataUrl)
        .catch(() => setLogoDataUrl(""));
    } else {
      setLogoDataUrl("");
    }
  }, [settings.companyLogoPath]);

  // Reload avatar when adminAvatarPath changes
  useEffect(() => {
    if (settings.adminAvatarPath) {
      api
        .getStoredImageDataUrl(settings.adminAvatarPath)
        .then(setAvatarDataUrl)
        .catch(() => setAvatarDataUrl(""));
    } else {
      setAvatarDataUrl("");
    }
  }, [settings.adminAvatarPath]);

  const handleLock = useCallback(async () => {
    const current = authRef.current;
    if (current.mandatoryTotpRequired || !current.isInitialized || current.isLocked) return;
    if (!current.appLockEnabled) {
      if (current.isAdmin) {
        setAppLockSetupState({ open: true, mode: "enable", lockAfterSave: true });
      } else {
        notify("请先登录管理员账号以开启并设置应用锁 PIN 码", "warning");
        setLoginModalOpen(true);
      }
      return;
    }
    try {
      const st = await api.lockApp();
      setAuth(st);
    } catch (err) {
      notify(String(err), "error");
    }
  }, [notify]);

  // Close onboarding preview automatically if app locks
  useEffect(() => {
    if (auth.isLocked) {
      setOnboardingPreviewStyle(null);
    }
  }, [auth.isLocked]);

  useEffect(() => {
    if (booting) return;
    const language = settings.uiLanguage || "system";
    setUiLanguage(language);
    saveStoredUiLanguage(language);
    setUiScaleMode(settings.uiScaleMode || "auto");
    setUiScaleManual(clampUiScale(settings.uiScale || 1.0));
  }, [booting, settings.uiLanguage, settings.uiScaleMode, settings.uiScale]);

  const applyAppearancePatch = useCallback(
    (patch: AppearancePreferencesInput) => {
      setPendingAppearancePatches((pending) => [...pending, patch]);
      // Keep rapid edits ordered and apply only the fields this request wrote.
      const write = appearanceWriteQueue.current.then(async () => {
        try {
          const updated = await api.updateAppearancePreferences(patch);
          const keys = Object.keys(patch) as Array<keyof AppearancePreferencesInput>;
          const savedPatch = Object.fromEntries(keys.map((key) => [key, updated[key]]));
          setSettings((prev) => ({ ...prev, ...savedPatch }));
          return updated;
        } catch (err) {
          notify(String(err), "error");
          return null;
        } finally {
          setPendingAppearancePatches((pending) => pending.filter((item) => item !== patch));
        }
      });
      appearanceWriteQueue.current = write;
      return write;
    },
    [notify]
  );

  // Global shortcuts for lock, search, sidebar, and zoom.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        auth.mandatoryTotpRequired ||
        !auth.isInitialized ||
        auth.isLocked ||
        onboardingPreviewOpen
      )
        return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "l") {
        e.preventDefault();
        handleLock();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        toggleSidebar();
      } else if ((e.metaKey || e.ctrlKey) && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        const nextScale = clampUiScale(effectiveUiZoom + 0.05);
        void applyAppearancePatch({ uiScaleMode: "manual", uiScale: nextScale });
      } else if ((e.metaKey || e.ctrlKey) && e.key === "-") {
        e.preventDefault();
        const nextScale = clampUiScale(effectiveUiZoom - 0.05);
        void applyAppearancePatch({ uiScaleMode: "manual", uiScale: nextScale });
      } else if ((e.metaKey || e.ctrlKey) && e.key === "0") {
        e.preventDefault();
        void applyAppearancePatch({ uiScaleMode: "auto" });
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") {
        const target = e.target as HTMLElement | null;
        const allowSelectAll =
          target instanceof HTMLInputElement ||
          target instanceof HTMLTextAreaElement ||
          Boolean(target?.isContentEditable) ||
          Boolean(target?.closest?.(".select-text, .select-all"));
        if (!allowSelectAll) {
          e.preventDefault();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    auth.mandatoryTotpRequired,
    auth.isInitialized,
    auth.isLocked,
    onboardingPreviewOpen,
    handleLock,
    toggleSidebar,
    effectiveUiZoom,
    applyAppearancePatch,
  ]);

  // Independent auto-lock idle timer whenever App Lock is enabled
  useEffect(() => {
    if (
      auth.mandatoryTotpRequired ||
      !auth.isInitialized ||
      !auth.appLockEnabled ||
      auth.isLocked ||
      settings.autoLockMinutes <= 0
    ) {
      return;
    }
    let timer: number | undefined;
    const ms = settings.autoLockMinutes * 60 * 1000;

    const resetTimer = () => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        api.lockApp().then(setAuth).catch(() => {});
      }, ms);
    };

    const events = ["mousemove", "keydown", "mousedown", "wheel", "touchstart"];
    events.forEach((ev) => window.addEventListener(ev, resetTimer, { passive: true }));
    resetTimer();

    return () => {
      if (timer) window.clearTimeout(timer);
      events.forEach((ev) => window.removeEventListener(ev, resetTimer));
    };
  }, [
    auth.mandatoryTotpRequired,
    auth.isInitialized,
    auth.appLockEnabled,
    auth.isLocked,
    settings.autoLockMinutes,
  ]);

  // Listen for native backend tray / window lifecycle events
  useEffect(() => {
    const unlisteners = [
      listen<RemoteLockStatus>("remote-lock-status-changed", (event) => {
        const wasBlocking = Boolean(remoteLockRef.current?.isBlocking);
        const next = event.payload;
        setRemoteLock(next);
        if (wasBlocking && !next.isBlocking) {
          void refreshAll();
        }
      }),
      listen<AuthStatus>("auth-status-changed", (event) => {
        if (authRef.current.mandatoryTotpRequired) {
          if (event.payload.mandatoryTotpRequired) {
            setAuth(event.payload);
          }
          return;
        }
        // While first-launch OnboardingSetup is still open (e.g. during optional TOTP binding),
        // don't flip isInitialized early and unmount the recovery-codes view; let onCompleted finish it.
        if (!authRef.current.isInitialized) return;
        setAuth(event.payload);
        if (!event.payload.isLocked && !event.payload.mandatoryTotpRequired) {
          api.getSettings().then(setSettings).catch(() => {});
        }
      }),
      listen("close-requested-prompt", () => {
        if (authRef.current.mandatoryTotpRequired || remoteLockRef.current?.isBlocking) return;
        setClosePromptOpen(true);
      }),
      listen("open-app-lock-setup", () => {
        const current = authRef.current;
        if (
          current.mandatoryTotpRequired ||
          remoteLockRef.current?.isBlocking ||
          !current.isInitialized ||
          current.isLocked
        ) return;
        if (current.isAdmin) {
          setAppLockSetupState({ open: true, mode: "enable", lockAfterSave: true });
        } else {
          notify("请先登录管理员账号以开启并设置应用锁 PIN 码", "warning");
          setLoginModalOpen(true);
        }
      }),
      listen("window-shown", () => {
        setWindowFocusNonce((n) => n + 1);
        if (authRef.current.mandatoryTotpRequired || remoteLockRef.current?.isBlocking) return;
        api.getAuthStatus().then(setAuth).catch(() => {});
      }),
    ];
    return () => {
      unlisteners.forEach((p) => p.then((fn) => fn()));
    };
  }, [notify, refreshAll]);

  // Close export dropdown on outside click
  useEffect(() => {
    if (!exportMenuOpen) return;
    const close = () => setExportMenuOpen(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [exportMenuOpen]);

  // Listen for updater & cloud sync progress events globally
  useEffect(() => {
    const unlisteners = [
      listen<UpdateDownloadProgress>("update-download-progress", (event) => {
        setUpdateProgress(event.payload);
      }),
      listen<SyncProgressEvent>("sync-progress", (event) => {
        setSyncProgress(event.payload);
      }),
    ];
    return () => {
      unlisteners.forEach((p) => p.then((fn) => fn()));
    };
  }, []);

  // Silent startup S3 sync check once after startup finishes
  useEffect(() => {
    if (
      startupSyncCheckedRef.current ||
      booting ||
      auth.mandatoryTotpRequired ||
      !auth.isInitialized ||
      auth.isLocked
    ) {
      return;
    }
    startupSyncCheckedRef.current = true;
    const timer = window.setTimeout(async () => {
      try {
        const cfg = await api.getSyncConfig();
        setSyncConfig(cfg);
        if (!cfg.enabled || !cfg.configured || !cfg.checkOnStartup) {
          return;
        }
        const status = await api.checkSyncStatus();
        setSyncStatus(status);
        if (
          status.state === "remote_ahead" ||
          status.state === "conflict" ||
          Boolean(status.passphraseError)
        ) {
          setSyncBannerOpen(true);
        }
      } catch {
        // Silently ignore offline/network errors on startup
      }
    }, 1800);

    return () => window.clearTimeout(timer);
  }, [booting, auth.mandatoryTotpRequired, auth.isInitialized, auth.isLocked]);

  const finalizeSyncSuccess = useCallback(
    async (res: SyncActionResult) => {
      setSyncBannerOpen(false);
      setSyncConflictOpen(false);
      if (res.direction === "pull") {
        clearMediaCache();
        await refreshAll();
      }
      try {
        const [cfg, st] = await Promise.all([
          api.getSyncConfig(),
          api.checkSyncStatus(),
        ]);
        setSyncConfig(cfg);
        setSyncStatus(st);
      } catch {
        // ignore follow-up status refresh error
      }
      return res;
    },
    [refreshAll]
  );

  const runSyncWithToast = useCallback(
    async (
      loadingTitle: string,
      progressMessage: string,
      phase: "checking" | "preparing",
      runner: () => Promise<SyncActionResult>
    ) => {
      if (syncing) return;
      setSyncing(true);
      setSyncProgress({
        phase,
        message: progressMessage,
        current: 0,
        total: 1,
        percent: 5,
      });
      const toastId = `sync-op-${Date.now()}`;
      try {
        await toast.promise(
          async () => {
            const res = await runner();
            return await finalizeSyncSuccess(res);
          },
          {
            id: toastId,
            loading: {
              title: loadingTitle,
              description: progressMessage,
            },
            success: (res) =>
              res.safetyBackupPath
                ? {
                    title: res.message,
                    description: "已自动保存安全备份快照",
                    duration: 6500,
                    action: {
                      label: "打开备份目录",
                      onAction: () => {
                        api.openFolderPath(res.safetyBackupPath!).catch(() => {});
                      },
                    },
                  }
                : { title: res.message },
            error: (err) => {
              const msg = String(err);
              if (msg.includes("CONFLICT:")) {
                window.setTimeout(() => toast.dismiss(toastId), 0);
                return { title: "检测到同步冲突", type: "warning", duration: 1500 };
              }
              return { title: "云端同步失败", description: msg };
            },
          }
        );
      } catch (err) {
        const msg = String(err);
        if (msg.includes("CONFLICT:")) {
          try {
            const st = await api.checkSyncStatus();
            setSyncStatus(st);
          } catch {
            // ignore
          }
          setSyncBannerOpen(false);
          setSyncConflictOpen(true);
        }
      } finally {
        setSyncing(false);
        setSyncProgress(null);
      }
    },
    [syncing, finalizeSyncSuccess]
  );

  const handleSyncNow = useCallback(
    () =>
      runSyncWithToast(
        "正在同步云端台账",
        "正在检查云端状态...",
        "checking",
        () => api.syncNow()
      ),
    [runSyncWithToast]
  );

  const handleSyncPush = useCallback(
    (force = false) =>
      runSyncWithToast(
        force ? "正在强制推送至云端" : "正在推送本地台账",
        "正在打包本地台账快照...",
        "preparing",
        () => api.syncPush(force)
      ),
    [runSyncWithToast]
  );

  const handleSyncPull = useCallback(
    (force = false) =>
      runSyncWithToast(
        force ? "正在从云端强制拉取" : "正在拉取云端台账",
        "正在读取云端台账...",
        "checking",
        () => api.syncPull(force)
      ),
    [runSyncWithToast]
  );

  // Silent background update check once after startup finishes
  useEffect(() => {
    if (
      startupUpdateCheckedRef.current ||
      booting ||
      auth.mandatoryTotpRequired ||
      !auth.isInitialized ||
      auth.isLocked ||
      !settings.autoCheckUpdates
    ) {
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      if (startupUpdateCheckedRef.current) return;
      startupUpdateCheckedRef.current = true;
      const manualResult = manualUpdateResultRef.current;
      api
        .checkForUpdates()
        .then((res) => {
          if (active && res.hasUpdate && manualUpdateResultRef.current === manualResult) {
            setAvailableUpdate(res);
          }
        })
        .catch(() => {
          // Silently ignore network/offline errors on startup
        });
    }, 1500);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [booting, auth.mandatoryTotpRequired, auth.isInitialized, auth.isLocked, settings.autoCheckUpdates]);

  const handleInstallUpdate = useCallback(
    async (repoOverride?: string, proxyOverride?: string) => {
      if (updatingApp) return;
      setUpdatingApp(true);
      setUpdateProgress({
        downloaded: 0,
        total: 0,
        percent: 0,
        phase: "downloading",
        message: "正在连接更新源...",
      });
      try {
        await api.downloadAndLaunchUpdate(
          repoOverride ?? settings.githubRepo,
          proxyOverride ?? settings.updateProxyUrl
        );
      } catch (err) {
        setUpdatingApp(false);
        setUpdateProgress(null);
        notify(`更新失败：${String(err)}`, "error");
      }
    },
    [updatingApp, settings.githubRepo, settings.updateProxyUrl, notify]
  );

  // Precompute status and search haystack ONCE per instrument load/threshold change
  const statusById = useMemo(
    () => buildInstrumentStatusMap(instruments, settings.warningThresholds, locale),
    [instruments, settings.warningThresholds, locale]
  );

  const searchIndexById = useMemo(() => {
    const map = new Map<number, string>();
    for (let i = 0; i < instruments.length; i++) {
      const inst = instruments[i];
      map.set(
        inst.id,
        `${inst.name}\0${inst.serialNo}\0${inst.modelSpec}\0${inst.location}\0${inst.department}\0${inst.remark}\0${inst.supplier}\0${inst.calAgency}\0${inst.contactPerson}`.toLowerCase()
      );
    }
    return map;
  }, [instruments]);

  const deferredSearchQuery = useDeferredValue(searchQuery);

  // Category scoped counts & lists
  const tabCounts = useMemo(() => {
    let gauge = 0;
    let fixture = 0;
    for (const i of instruments) {
      if (i.category === "fixture") fixture++;
      else gauge++;
    }
    return { gauge, fixture, all: instruments.length };
  }, [instruments]);

  const categoryScoped = useMemo(() => {
    if (activeTab === "all") return instruments;
    return instruments.filter((i) => i.category === activeTab);
  }, [instruments, activeTab]);

  const departmentOptions = useMemo(() => {
    const set = new Set<string>();
    categoryScoped.forEach((i) => {
      if (i.department.trim()) set.add(i.department.trim());
    });
    return Array.from(set).sort();
  }, [categoryScoped]);

  // Multi-tier warning thresholds & global expiry alert summary
  const descThresholds = useMemo(
    () => sortThresholdsDesc(settings.warningThresholds),
    [settings.warningThresholds]
  );

  const maxWarningDays = useMemo(
    () => getMaxWarningDays(settings.warningThresholds, settings.warningDays),
    [settings.warningThresholds, settings.warningDays]
  );

  const alertSummary = useMemo(
    () =>
      summarizeExpiryAlerts(
        instruments,
        settings.warningThresholds,
        statusById
      ),
    [instruments, settings.warningThresholds, statusById]
  );

  // Reset numeric expiryFilter if that custom threshold was deleted
  useEffect(() => {
    if (
      typeof expiryFilter === "number" &&
      !descThresholds.some((t) => t.days === expiryFilter)
    ) {
      setExpiryFilter("all");
    }
  }, [expiryFilter, descThresholds]);

  const recordAlertPopupShown = useCallback(() => {
    writeStorage(ALERT_LAST_SHOWN_DATE_KEY, getTodayStr());
    writeStorage(ALERT_LAST_SHOWN_TS_KEY, String(Date.now()));
  }, []);

  const openAlertModal = useCallback(() => {
    setAlertModalOpen(true);
    recordAlertPopupShown();
  }, [recordAlertPopupShown]);

  const handleToggleMuteToday = useCallback((muted: boolean) => {
    setMutedToday(muted);
    writeStorage(ALERT_MUTED_DATE_KEY, muted ? getTodayStr() : "");
  }, []);

  // Auto-open expiry alert popup on startup based on user rules
  useEffect(() => {
    if (
      startupAlertCheckedRef.current ||
      booting ||
      loading ||
      !instrumentsLoaded ||
      auth.mandatoryTotpRequired ||
      !auth.isInitialized ||
      auth.isLocked
    ) {
      return;
    }
    startupAlertCheckedRef.current = true;

    if (!settings.alertPopupEnabled || alertSummary.totalAlertCount === 0) {
      return;
    }

    const today = getTodayStr();
    if (readStorage(ALERT_MUTED_DATE_KEY) === today) {
      return;
    }

    const freq = settings.alertPopupFrequency || "every_open";
    const lastDate = readStorage(ALERT_LAST_SHOWN_DATE_KEY);
    const lastTs = Number(readStorage(ALERT_LAST_SHOWN_TS_KEY) || "0");

    if (freq === "daily" && lastDate === today) {
      return;
    }
    if (freq === "interval") {
      const intervalMs =
        Math.max(1, settings.alertPopupIntervalHours || 4) * 3600 * 1000;
      if (lastDate === today && lastTs > 0 && Date.now() - lastTs < intervalMs) {
        return;
      }
    }

    const timer = window.setTimeout(() => {
      setAlertModalOpen(true);
      recordAlertPopupShown();
    }, 450);

    return () => window.clearTimeout(timer);
  }, [
    booting,
    loading,
    instrumentsLoaded,
    auth.mandatoryTotpRequired,
    auth.isInitialized,
    auth.isLocked,
    settings.alertPopupEnabled,
    settings.alertPopupFrequency,
    settings.alertPopupIntervalHours,
    alertSummary.totalAlertCount,
    recordAlertPopupShown,
  ]);

  // Periodic interval reminder when app remains open
  useEffect(() => {
    if (
      booting ||
      auth.mandatoryTotpRequired ||
      !auth.isInitialized ||
      auth.isLocked ||
      !settings.alertPopupEnabled ||
      settings.alertPopupFrequency !== "interval"
    ) {
      return;
    }

    const intervalMs =
      Math.max(1, settings.alertPopupIntervalHours || 4) * 3600 * 1000;

    const timer = window.setInterval(() => {
      if (
        alertSummary.totalAlertCount === 0 ||
        alertModalOpen ||
        settingsModalOpen ||
        drawerOpen
      ) {
        return;
      }
      const today = getTodayStr();
      const isMuted = readStorage(ALERT_MUTED_DATE_KEY) === today;
      setMutedToday(isMuted);
      if (isMuted) return;

      const lastDate = readStorage(ALERT_LAST_SHOWN_DATE_KEY);
      const lastTs = Number(readStorage(ALERT_LAST_SHOWN_TS_KEY) || "0");
      if (lastDate !== today || Date.now() - lastTs >= intervalMs) {
        setAlertModalOpen(true);
        recordAlertPopupShown();
      }
    }, 60 * 1000);

    return () => window.clearInterval(timer);
  }, [
    booting,
    auth.mandatoryTotpRequired,
    auth.isInitialized,
    auth.isLocked,
    settings.alertPopupEnabled,
    settings.alertPopupFrequency,
    settings.alertPopupIntervalHours,
    alertSummary.totalAlertCount,
    alertModalOpen,
    settingsModalOpen,
    drawerOpen,
    recordAlertPopupShown,
  ]);

  // Calibration status distribution for sidebar navigation & compliance health bar
  const stats = useMemo(() => {
    let valid = 0;
    let warning = 0;
    let expired = 0;
    let exempt = 0;
    const tierCountMap = new Map<string, number>();
    for (const t of descThresholds) {
      tierCountMap.set(t.id, 0);
    }

    for (const inst of categoryScoped) {
      const info = statusById.get(inst.id);
      if (!info || info.status === "exempt") exempt++;
      else if (info.status === "valid") valid++;
      else if (info.status === "warning") {
        warning++;
        if (info.matchedThreshold) {
          tierCountMap.set(
            info.matchedThreshold.id,
            (tierCountMap.get(info.matchedThreshold.id) || 0) + 1
          );
        }
      } else if (info.status === "expired") expired++;
    }

    const controlled = valid + warning + expired;
    const compliancePct =
      controlled > 0 ? Math.round(((valid + warning) / controlled) * 100) : 100;

    const tierSegments = descThresholds.map((t) => ({
      id: t.id,
      label: t.label,
      days: t.days,
      color: t.color,
      count: tierCountMap.get(t.id) || 0,
    }));

    return {
      total: categoryScoped.length,
      valid,
      warning,
      expired,
      exempt,
      controlled,
      compliancePct,
      tierSegments,
    };
  }, [categoryScoped, statusById, descThresholds]);

  // Cumulative counts for list expiry filter pills (0 <= daysRemaining <= threshold.days)
  const expiryFilterCounts = useMemo(() => {
    let expired = 0;
    const byDays: Record<number, number> = {};
    for (const t of descThresholds) {
      byDays[t.days] = 0;
    }
    for (const inst of categoryScoped) {
      const st = statusById.get(inst.id);
      if (!st || st.daysRemaining === null) continue;
      if (st.daysRemaining < 0) {
        expired++;
      } else {
        for (const t of descThresholds) {
          if (st.daysRemaining <= t.days) {
            byDays[t.days] += 1;
          }
        }
      }
    }
    return { expired, byDays };
  }, [categoryScoped, statusById, descThresholds]);

  // Filtered and sorted rows (O(1) precomputed status & search haystack lookup)
  const filteredInstruments = useMemo(() => {
    const combined = {
      statusFilter,
      expiryFilter,
      calTypeFilter,
      searchQuery: deferredSearchQuery,
      columnFilters,
    };
    const list = categoryScoped.filter((inst) =>
      matchesInstrumentFilters(inst, statusById, searchIndexById, combined)
    );
    return sortInstruments(list, sortMode, statusById);
  }, [
    categoryScoped,
    statusById,
    searchIndexById,
    statusFilter,
    expiryFilter,
    calTypeFilter,
    deferredSearchQuery,
    columnFilters,
    sortMode,
  ]);

  const deferredFilteredInstruments = useDeferredValue(filteredInstruments);

  // Reset to page 1 when category, filter, sort, or search query changes
  useEffect(() => {
    setCurrentPage(1);
  }, [
    activeTab,
    statusFilter,
    expiryFilter,
    calTypeFilter,
    columnFilters,
    sortMode,
    deferredSearchQuery,
  ]);

  const isShowAll = pageSize === "all";
  const totalFilteredCount = deferredFilteredInstruments.length;
  const totalPages = isShowAll
    ? 1
    : Math.max(1, Math.ceil(totalFilteredCount / pageSize));
  const safePage = isShowAll ? 1 : Math.min(currentPage, totalPages);
  const pageStartIndex = isShowAll ? 0 : (safePage - 1) * pageSize;

  useEffect(() => {
    if (!isShowAll && currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [isShowAll, currentPage, totalPages]);

  const pagedInstruments = useMemo(() => {
    if (isShowAll) return deferredFilteredInstruments;
    return deferredFilteredInstruments.slice(
      pageStartIndex,
      pageStartIndex + pageSize
    );
  }, [deferredFilteredInstruments, isShowAll, pageStartIndex, pageSize]);

  // Keep selected IDs strictly scoped to currently visible filtered records (prevents accidental edits/deletes on hidden items)
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const validSet = new Set(filteredInstruments.map((i) => i.id));
      let changed = false;
      const next = new Set<number>();
      prev.forEach((id) => {
        if (validSet.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [filteredInstruments]);

  const selectedInstruments = useMemo(() => {
    if (selectedIds.size === 0) return [];
    return filteredInstruments.filter((i) => selectedIds.has(i.id));
  }, [filteredInstruments, selectedIds]);

  const allVisibleSelected = useMemo(() => {
    if (pagedInstruments.length === 0 || selectedIds.size === 0) return false;
    for (let i = 0; i < pagedInstruments.length; i++) {
      if (!selectedIds.has(pagedInstruments[i].id)) return false;
    }
    return true;
  }, [pagedInstruments, selectedIds]);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
    lastSelectedIdRef.current = null;
  }, []);

  const handleToggleSelect = useCallback(
    (id: number, shiftKey: boolean) => {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        const anchorId = lastSelectedIdRef.current;
        if (shiftKey && anchorId !== null && anchorId !== id) {
          const list = deferredFilteredInstruments;
          const startIdx = list.findIndex((item) => item.id === anchorId);
          const endIdx = list.findIndex((item) => item.id === id);
          if (startIdx !== -1 && endIdx !== -1) {
            const lo = Math.min(startIdx, endIdx);
            const hi = Math.max(startIdx, endIdx);
            const shouldSelect = !prev.has(id);
            for (let i = lo; i <= hi; i++) {
              if (shouldSelect) next.add(list[i].id);
              else next.delete(list[i].id);
            }
            return next;
          }
        }
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      lastSelectedIdRef.current = id;
    },
    [deferredFilteredInstruments]
  );

  const handleToggleSelectAllVisible = useCallback(() => {
    setSelectedIds((prev) => {
      if (pagedInstruments.length === 0) return prev;
      let allChecked = true;
      for (let i = 0; i < pagedInstruments.length; i++) {
        if (!prev.has(pagedInstruments[i].id)) {
          allChecked = false;
          break;
        }
      }
      const next = new Set(prev);
      if (allChecked) {
        for (let i = 0; i < pagedInstruments.length; i++) {
          next.delete(pagedInstruments[i].id);
        }
      } else {
        for (let i = 0; i < pagedInstruments.length; i++) {
          next.add(pagedInstruments[i].id);
        }
      }
      return next;
    });
    lastSelectedIdRef.current = null;
  }, [pagedInstruments]);

  const handleSelectAllFiltered = useCallback(() => {
    setSelectedIds(new Set(filteredInstruments.map((i) => i.id)));
    lastSelectedIdRef.current = null;
  }, [filteredInstruments]);

  // Esc clears active table selection when no overlay/modal is open
  useEffect(() => {
    if (
      activeWorkspace !== "ledger" ||
      selectedIds.size === 0 ||
      batchEditOpen ||
      drawerOpen ||
      commandOpen ||
      settingsModalOpen ||
      alertModalOpen ||
      importModalOpen ||
      loginModalOpen ||
      Boolean(lightboxState) ||
      Boolean(reportInstrument) ||
      appLockSetupState.open ||
      closePromptOpen ||
      onboardingPreviewOpen ||
      syncConflictOpen ||
      auth.isLocked
    ) {
      return;
    }
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        clearSelection();
      }
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [
    selectedIds.size,
    batchEditOpen,
    drawerOpen,
    commandOpen,
    settingsModalOpen,
    alertModalOpen,
    importModalOpen,
    loginModalOpen,
    lightboxState,
    reportInstrument,
    appLockSetupState.open,
    closePromptOpen,
    onboardingPreviewOpen,
    syncConflictOpen,
    auth.isLocked,
    activeWorkspace,
    clearSelection,
  ]);

  // "全部" mode activates the refactored virtual engine (> 50 rows);
  // numeric pages (30/50/100) render natively with zero flash, while 200/page
  // automatically engages virtualization if > 120 rows are present.
  const virtualizeThreshold = isShowAll ? 50 : 120;

  const handlePageSizeChange = useCallback(
    (nextSize: PageSizeOption) => {
      if (pageSize !== "all" && nextSize !== "all") {
        const anchorIndex = (safePage - 1) * pageSize;
        setCurrentPage(Math.floor(anchorIndex / nextSize) + 1);
      } else {
        setCurrentPage(1);
      }
      writeStorage(PAGE_SIZE_KEY, String(nextSize));
      setPageSize(nextSize);
    },
    [pageSize, safePage]
  );

  const handleAppReset = useCallback((res: ResetAppResult) => {
    clearMediaCache();
    void wipeAllWorkbenchBrowserState();
    void import("@/workbench/tools/pdf-balloon/core/pdf")
      .then((m) => m.clearPdfResourceCache())
      .catch(() => {});
    setSettingsModalOpen(false);
    setOnboardingPreviewStyle(null);
    setDrawerOpen(false);
    setEditingInstrument(null);
    setAlertModalOpen(false);
    setCommandOpen(false);
    setImportModalOpen(false);
    setBatchEditOpen(false);
    setSelectedIds(new Set());
    lastSelectedIdRef.current = null;
    setReportInstrument(null);
    setLightboxState(null);
    setAvailableUpdate(null);
    setSyncConfig(null);
    setSyncStatus(null);
    setSyncBannerOpen(false);
    setSyncConflictOpen(false);
    setLoginModalOpen(false);
    setClosePromptOpen(false);
    setInstruments([]);
    setInstrumentsLoaded(false);
    setLogoDataUrl("");
    setAvatarDataUrl("");
    setSettings(DEFAULT_SETTINGS);
    setActiveWorkspace("ledger");
    setActiveWorkbenchToolId(null);
    setMountedWorkbenchTools([]);
    setWorkbenchImmersive(false);
    setWorkbenchIncomingFiles({});
    setActiveTab("gauge");
    setStatusFilter("all");
    setExpiryFilter("all");
    setCalTypeFilter("all");
    setColumnFilters(DEFAULT_TABLE_COLUMN_FILTERS);
    setSearchQuery("");
    setSortMode("seq");
    setPageSize(DEFAULT_PAGE_SIZE);
    setCurrentPage(1);
    writeStorage(PAGE_SIZE_KEY, "");
    writeStorage(ALERT_MUTED_DATE_KEY, "");
    writeStorage(ALERT_LAST_SHOWN_DATE_KEY, "");
    writeStorage(ALERT_LAST_SHOWN_TS_KEY, "");
    try {
      window.sessionStorage.removeItem(SESSION_ROUTE_KEY);
    } catch {
      // ignore
    }
    setMutedToday(false);
    startupAlertCheckedRef.current = false;
    startupUpdateCheckedRef.current = false;
    startupSyncCheckedRef.current = false;
    setAuth(res.auth);

    if (res.backup) {
      const backupPath = res.backup.path;
      toast<AppToastData>({
        title: `已自动备份 ${res.backup.instrumentCount} 台设备`,
        description: "本地数据已重置并恢复至首次安装状态",
        type: "success",
        duration: 7000,
        data: { kind: "brand", badge: "初始化" },
        action: {
          label: "打开目录",
          onAction: () => {
            api.openFolderPath(backupPath).catch(() => {});
          },
        },
      });
    } else {
      toast<AppToastData>({
        title: "已完成初始化",
        description: "已恢复至首次安装状态",
        type: "success",
        data: { kind: "brand" },
      });
    }
  }, []);

  const handleLogout = async () => {
    const ok = await confirmDialog({
      title: "退出管理员登录",
      description: "退出后将切换为只读浏览视图，新增、编辑设备或修改系统设置需重新登录。",
      confirmText: "退出登录",
      cancelText: "取消",
    });
    if (!ok) return;
    try {
      const st = await api.adminLogout();
      setAuth(st);
      notify("已退出管理员模式，当前为只读浏览视图", "info");
    } catch (err) {
      notify(String(err), "error");
    }
  };

  const handleOpenFeedback = () => {
    const feedbackUrl = "https://github.com/MuY-DG/instrument-ledger/issues";
    if (!isTauriEnvironment()) {
      window.open(feedbackUrl, "_blank", "noopener,noreferrer");
      return;
    }
    void openUrl(feedbackUrl).catch((err) => {
      notify(`${t("无法打开意见反馈", "Could not open feedback")}: ${String(err)}`, "error");
    });
  };

  const handleDisableAppLock = async () => {
    try {
      const st = await api.disableAppLock();
      setAuth(st);
      const updated = await api.getSettings();
      setSettings(updated);
      notify("已关闭独立应用锁", "success");
    } catch (err) {
      notify(String(err), "error");
    }
  };

  const handleDelete = useCallback(
    async (inst: Instrument) => {
      const ok = await confirmDialog({
        title: "删除设备",
        description: `确定删除「${inst.name}」${inst.serialNo ? `（${inst.serialNo}）` : ""}？将同时清理位置照片及 ${inst.reportCount} 份报告，不可恢复。`,
        confirmText: "按住删除",
        destructive: true,
        holdToConfirm: true,
      });
      if (!ok) return;
      try {
        await api.deleteInstrument(inst.id);
        setInstruments((prev) => prev.filter((i) => i.id !== inst.id));
        notify("设备记录已删除", "success");
      } catch (err) {
        notify(String(err), "error");
      }
    },
    [notify]
  );

  const handleExportExcel = async (
    scope: "all" | "filtered" | "selected"
  ) => {
    setExportMenuOpen(false);
    const list =
      scope === "selected"
        ? selectedInstruments
        : scope === "filtered"
          ? filteredInstruments
          : instruments;
    if (list.length === 0) {
      notify("当前没有可导出的台账记录", "warning");
      return;
    }

    const isBatch = scope === "selected";
    try {
      const suffix =
        scope === "selected"
          ? `已选${list.length}项`
          : scope === "filtered"
            ? "筛选结果"
            : "完整双台账";
      const dest = await save({
        title: "导出监视与测量管理台账 Excel",
        defaultPath: `${settings.docCode || "JSSK-MPR-170"}_${settings.docTitle || "仪器台账"}_${suffix}_${getTodayStr()}.xlsx`,
        filters: [{ name: "Excel 工作簿", extensions: ["xlsx"] }],
      });
      if (!dest) return;

      if (isBatch) setBatchExporting(true);
      else setExportStatus("loading");

      await toast.promise(
        async () => {
          let logoPayload: { mime: string; base64: string } | null = null;
          if (settings.companyLogoPath) {
            try {
              const p = await api.readStoredFileBase64(settings.companyLogoPath);
              logoPayload = { mime: p.mime, base64: p.base64 };
            } catch {
              logoPayload = null;
            }
          }

          const bytes = await exportJsskExcel(list, settings, logoPayload);
          const b64 = uint8ArrayToBase64(bytes);
          await api.writeExternalFileBase64(dest, b64);
          if (!isBatch) setExportSuccess();
        },
        {
          loading: {
            title: "正在导出 Excel 台账",
            description: `共 ${list.length} 条记录`,
          },
          success: {
            title: "Excel 台账已导出",
            description: `共 ${list.length} 条记录`,
            duration: 6000,
            action: {
              label: "打开目录",
              onAction: () => {
                api.openFolderPath(dest).catch(() => {});
              },
            },
          },
          error: (err) => ({
            title: "导出 Excel 失败",
            description: String(err),
          }),
        }
      );
    } catch {
      if (!isBatch) setExportStatus("idle");
    } finally {
      if (isBatch) setBatchExporting(false);
    }
  };

  const handleBatchDelete = useCallback(async () => {
    if (batchDeleting || selectedInstruments.length === 0) return;
    const count = selectedInstruments.length;
    const totalReports = selectedInstruments.reduce(
      (sum, inst) => sum + inst.reportCount,
      0
    );
    const ok = await confirmDialog({
      title: `批量删除 ${count} 台设备`,
      description: `确定永久删除已选中的 ${count} 台设备记录？${
        totalReports > 0
          ? `将同时清理关联的位置照片及 ${totalReports} 份校验报告，`
          : "将同时清理关联的位置照片，"
      }此操作不可恢复。`,
      confirmText: "按住批量删除",
      destructive: true,
      holdToConfirm: true,
    });
    if (!ok) return;

    const ids = selectedInstruments.map((i) => i.id);
    const idSet = new Set(ids);
    setBatchDeleting(true);
    try {
      const res = await api.batchDeleteInstruments(ids);
      setInstruments((prev) => prev.filter((i) => !idSet.has(i.id)));
      clearSelection();
      if (editingInstrument && idSet.has(editingInstrument.id)) {
        setDrawerOpen(false);
        setEditingInstrument(null);
      }
      notify(`已批量删除 ${res.affectedCount} 台设备记录`, "success");
    } catch (err) {
      notify(`批量删除失败：${String(err)}`, "error");
    } finally {
      setBatchDeleting(false);
    }
  }, [batchDeleting, selectedInstruments, clearSelection, editingInstrument, notify]);

  const handlePrint = useCallback((itemsOverride?: Instrument[]) => {
    setPrintOverrideItems(itemsOverride ?? null);
    setPrintMounted(true);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        window.print();
      });
    });
  }, []);

  const openCreateDrawer = useCallback(() => {
    setEditingInstrument(null);
    setDrawerMode("create");
    setDrawerOpen(true);
  }, []);

  const openEditDrawer = useCallback((inst: Instrument) => {
    setEditingInstrument(inst);
    setDrawerMode("edit");
    setDrawerOpen(true);
  }, []);

  const openViewDrawer = useCallback((inst: Instrument) => {
    setEditingInstrument(inst);
    setDrawerMode("view");
    setDrawerOpen(true);
  }, []);

  const handleOpenPhotoLightbox = useCallback((inst: Instrument) => {
    setLightboxState({
      photoPath: inst.photoPath,
      title: `${inst.name} ${inst.serialNo ? `(${inst.serialNo})` : ""}`,
      subtitle: inst.location || "未登记存放位置",
    });
  }, []);

  const handleOpenReportModal = useCallback((inst: Instrument) => {
    setReportInstrument(inst);
  }, []);

  const openSettingsTab = (tab: SettingsTab) => {
    setSettingsInitialTab(tab);
    setSettingsModalOpen(true);
  };

  const handleSelectStatusFilter = useCallback((next: StatusFilter) => {
    setStatusFilter(next);
    setColumnFilters((prev) => ({
      ...prev,
      statuses: next === "all" ? [] : [next],
    }));
    if (next === "expired") {
      setExpiryFilter("expired");
    } else {
      setExpiryFilter("all");
    }
  }, []);

  const handleToggleStatusMulti = useCallback((target: CalibrationStatus) => {
    setColumnFilters((prev) => {
      const current =
        prev.statuses.length > 0
          ? prev.statuses
          : statusFilter !== "all"
            ? [statusFilter]
            : [];
      const next = current.includes(target)
        ? current.filter((s) => s !== target)
        : [...current, target];

      if (next.length === 0) {
        setStatusFilter("all");
        setExpiryFilter((ef) => (ef === "expired" ? "all" : ef));
      } else if (next.length === 1) {
        setStatusFilter(next[0]);
        setExpiryFilter(next[0] === "expired" ? "expired" : "all");
      } else {
        setStatusFilter("all");
        setExpiryFilter((ef) => (ef === "expired" ? "all" : ef));
      }
      return { ...prev, statuses: next };
    });
  }, [statusFilter]);

  const handleSelectExpiryFilter = useCallback(
    (next: ExpiryFilter) => {
      setExpiryFilter(next);
      if (next === "expired") {
        setStatusFilter("expired");
        setColumnFilters((prev) => ({ ...prev, statuses: ["expired"] }));
      } else if (typeof next === "number") {
        setStatusFilter("all");
        setColumnFilters((prev) =>
          prev.statuses.length > 0 ? { ...prev, statuses: [] } : prev
        );
      } else if (statusFilter === "expired") {
        setStatusFilter("all");
        setColumnFilters((prev) =>
          prev.statuses.length === 1 && prev.statuses[0] === "expired"
            ? { ...prev, statuses: [] }
            : prev
        );
      }
    },
    [statusFilter]
  );

  const handleUpdateColumnFilters = useCallback(
    (patch: Partial<TableColumnFilters>) => {
      setColumnFilters((prev) => ({ ...prev, ...patch }));
    },
    []
  );

  const handleApplyFilterFromAlertModal = (next: ExpiryFilter) => {
    setActiveWorkspace("ledger");
    setWorkbenchImmersive(false);
    setActiveTab("all");
    setCalTypeFilter("all");
    setColumnFilters(DEFAULT_TABLE_COLUMN_FILTERS);
    setSearchQuery("");
    handleSelectExpiryFilter(next);
    setSortMode("expiry");
  };

  // QI/QC Workbench navigation handlers
  const openWorkbenchHub = useCallback(() => {
    setActiveWorkspace("workbench");
    setActiveWorkbenchToolId(null);
    setWorkbenchImmersive(false);
  }, []);

  const launchWorkbenchTool = useCallback(
    (toolId: string, incomingFile?: File) => {
      setActiveWorkspace("workbench");
      setMountedWorkbenchTools((prev) =>
        prev.includes(toolId) ? prev : [...prev, toolId]
      );
      setActiveWorkbenchToolId(toolId);
      if (incomingFile) {
        const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        setWorkbenchIncomingFiles((prev) => ({
          ...prev,
          [toolId]: { id, file: incomingFile },
        }));
      }
    },
    []
  );

  const closeWorkbenchTool = useCallback((toolId: string) => {
    setMountedWorkbenchTools((prev) => prev.filter((id) => id !== toolId));
    setActiveWorkbenchToolId((current) => {
      if (current === toolId) {
        setWorkbenchImmersive(false);
        return null;
      }
      return current;
    });
  }, []);

  const consumeWorkbenchIncomingFile = useCallback((toolId: string, fileId: string) => {
    setWorkbenchIncomingFiles((prev) =>
      prev[toolId]?.id === fileId ? { ...prev, [toolId]: null } : prev
    );
  }, []);

  const handleWorkbenchCacheLimitChanged = useCallback((nextMb: number) => {
    setSettings((prev) => ({ ...prev, workbenchCacheLimitMb: nextMb }));
  }, []);

  const handleWorkbenchCacheCleared = useCallback(() => {
    setMountedWorkbenchTools((prev) => prev.filter((id) => id !== "pdf-balloon"));
    setActiveWorkbenchToolId((cur) => (cur === "pdf-balloon" ? null : cur));
    setWorkbenchImmersive(false);
    void import("@/workbench/tools/pdf-balloon/core/pdf")
      .then((m) => m.clearPdfResourceCache())
      .catch(() => {});
  }, []);

  const handleToggleWorkbenchImmersive = useCallback(() => {
    setWorkbenchImmersive((v) => !v);
  }, []);

  const hostOverlayOpen =
    commandOpen ||
    settingsModalOpen ||
    alertModalOpen ||
    importModalOpen ||
    loginModalOpen ||
    drawerOpen ||
    batchEditOpen ||
    Boolean(lightboxState) ||
    Boolean(reportInstrument) ||
    appLockSetupState.open ||
    closePromptOpen ||
    onboardingPreviewOpen ||
    Boolean(onboardingRecoveryCodes) ||
    syncConflictOpen ||
    auth.mandatoryTotpRequired ||
    auth.isLocked;

  // Dynamic Sidebar Navigation config (visibility & custom drag order)
  const sidebarNavConfig = useMemo(
    () => parseSidebarNavConfig(settings.sidebarNavConfig),
    [settings.sidebarNavConfig]
  );

  // Direct Ledger .xlsx Drag-and-Drop Import (Tauri native + HTML5 fallback)
  const ledgerDropRef = useRef<HTMLDivElement | null>(null);
  const [ledgerDraggingExcel, setLedgerDraggingExcel] = useState(false);
  const [droppedImportFile, setDroppedImportFile] = useState<{
    path?: string;
    file?: File;
  } | null>(null);
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const tRef = useRef(t);
  tRef.current = t;

  const ledgerDropActive =
    auth.isInitialized &&
    auth.isAdmin &&
    activeWorkspace === "ledger" &&
    !hostOverlayOpen;

  useEffect(() => {
    if (!ledgerDropActive) {
      setLedgerDraggingExcel(false);
      return;
    }

    let unlisten: (() => void) | undefined;
    let cancelled = false;

    const hitTest = (pos: { x: number; y: number }): boolean => {
      const el = ledgerDropRef.current;
      if (!el) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return false;
      const dpr = window.devicePixelRatio || 1;
      const lx = pos.x / dpr;
      const ly = pos.y / dpr;
      const inLogical =
        lx >= rect.left && lx <= rect.right && ly >= rect.top && ly <= rect.bottom;
      if (inLogical) return true;
      return (
        pos.x >= rect.left &&
        pos.x <= rect.right &&
        pos.y >= rect.top &&
        pos.y <= rect.bottom
      );
    };

    import("@tauri-apps/api/webview")
      .then(({ getCurrentWebview }) =>
        getCurrentWebview().onDragDropEvent((event) => {
          if (cancelled) return;
          const payload = event.payload;
          if (payload.type === "enter" || payload.type === "over") {
            setLedgerDraggingExcel(hitTest(payload.position));
          } else if (payload.type === "leave") {
            setLedgerDraggingExcel(false);
          } else if (payload.type === "drop") {
            const inside = hitTest(payload.position);
            setLedgerDraggingExcel(false);
            if (!inside || payload.paths.length === 0) return;
            const xlsxPath = payload.paths.find((p) =>
              p.toLowerCase().endsWith(".xlsx")
            );
            if (!xlsxPath) {
              notifyRef.current(
                tRef.current(
                  "请拖入 .xlsx 格式的 Excel 台账文件",
                  "Please drop an .xlsx Excel file"
                ),
                "error"
              );
              return;
            }
            setDroppedImportFile({ path: xlsxPath });
            setImportModalOpen(true);
          }
        })
      )
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {
        // Ignore in pure browser mode; HTML5 handlers provide fallback
      });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [ledgerDropActive]);

  const handleLedgerDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!ledgerDropActive) return;
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    if (!ledgerDraggingExcel) setLedgerDraggingExcel(true);
  };

  const handleLedgerDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!ledgerDropActive) return;
    const related = e.relatedTarget as Node | null;
    if (related && e.currentTarget.contains(related)) return;
    setLedgerDraggingExcel(false);
  };

  const handleLedgerDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!ledgerDropActive) return;
    e.preventDefault();
    setLedgerDraggingExcel(false);
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length === 0) return;
    const xlsxFile = files.find((f) => f.name.toLowerCase().endsWith(".xlsx"));
    if (!xlsxFile) {
      notify(
        t("请拖入 .xlsx 格式的 Excel 台账文件", "Please drop an .xlsx Excel file"),
        "error"
      );
      return;
    }
    setDroppedImportFile({ file: xlsxFile });
    setImportModalOpen(true);
  };

  const syncReady = Boolean(syncConfig?.configured && syncConfig?.enabled);
  const syncHasError = Boolean(syncStatus?.passphraseError);
  const syncNeedsAttention = syncHasError || syncStatus?.state === "conflict";
  const syncRemoteAhead = syncStatus?.state === "remote_ahead";
  const syncTooltip = syncing
    ? t("正在与 S3 云端同步...", "Syncing with S3 cloud...")
    : !syncReady
      ? t("配置 S3 兼容云端同步", "Configure S3 Cloud Sync")
      : syncStatus?.passphraseError || syncStatus?.summary ||
        t("点击立即与 S3 云端同步", "Click to sync with S3 cloud");
  const handleTitleBarSyncClick = () => {
    if (!syncReady || syncHasError) {
      openSettingsTab("sync");
    } else if (syncStatus?.state === "conflict") {
      setSyncConflictOpen(true);
    } else {
      handleSyncNow();
    }
  };
  const syncTone = syncNeedsAttention
    ? "bg-rose-500"
    : syncRemoteAhead
      ? "bg-sky-500 animate-pulse"
      : syncStatus?.state === "local_ahead"
        ? "bg-amber-500"
        : syncStatus?.state === "up_to_date"
          ? "bg-emerald-500"
          : "bg-zinc-400";

  const resetAllFilters = useCallback(() => {
    setStatusFilter("all");
    setExpiryFilter("all");
    setCalTypeFilter("all");
    setColumnFilters(DEFAULT_TABLE_COLUMN_FILTERS);
    setSearchQuery("");
  }, []);

  const compactToolbar = settings.compactToolbar !== false;
  const hasActiveFilters =
    statusFilter !== "all" ||
    expiryFilter !== "all" ||
    calTypeFilter !== "all" ||
    searchQuery.trim() !== "" ||
    hasActiveTableColumnFilters(columnFilters);

  const tableHeaderFilterContext = useMemo<TableHeaderFilterContext>(
    () => ({
      categoryScoped,
      statusById,
      searchIndexById,
      departmentOptions,
      descThresholds,
      statusFilter,
      expiryFilter,
      calTypeFilter,
      searchQuery: deferredSearchQuery,
      columnFilters,
      onSelectStatusFilter: handleSelectStatusFilter,
      onToggleStatusMulti: handleToggleStatusMulti,
      onSelectExpiryFilter: handleSelectExpiryFilter,
      onCalTypeFilterChange: setCalTypeFilter,
      onUpdateColumnFilters: handleUpdateColumnFilters,
    }),
    [
      categoryScoped,
      statusById,
      searchIndexById,
      departmentOptions,
      descThresholds,
      statusFilter,
      expiryFilter,
      calTypeFilter,
      deferredSearchQuery,
      columnFilters,
      handleSelectStatusFilter,
      handleToggleStatusMulti,
      handleSelectExpiryFilter,
      handleUpdateColumnFilters,
    ]
  );

  const columnFiltersResetKey = useMemo(
    () =>
      [
        columnFilters.names.join(","),
        columnFilters.departments.join(","),
        columnFilters.serialNos.join(","),
        columnFilters.modelSpecs.join(","),
        columnFilters.locations.join(","),
        columnFilters.photoFilter,
        columnFilters.cycles.join(","),
        columnFilters.lastCalFrom,
        columnFilters.lastCalTo,
        columnFilters.nextCalPresence,
        columnFilters.nextCalFrom,
        columnFilters.nextCalTo,
        columnFilters.statuses.join(","),
        columnFilters.reportFilter,
      ].join("|"),
    [columnFilters]
  );

  const activeHeading =
    activeTab === "gauge"
      ? t("仪器 / 量具台账", "Gauges & Instruments")
      : activeTab === "fixture"
        ? t("尺寸检具台账", "Fixtures & Jigs")
        : t("全部设备台账", "All Equipment");

  const activeSubtitle =
    activeTab === "gauge"
      ? t(
          "管理仪器与量具校准周期、多级到期预警、检验报告与标准台账导出",
          "Track gauge calibration cycles, expiry alerts, certificates, and standard ledger exports"
        )
      : activeTab === "fixture"
        ? t(
            "管理尺寸检具台账、周期检定记录、存放位置照片与检验报告归档",
            "Manage fixture records, periodic checks, location photos, and certificate archives"
          )
        : t(
            "统一检索与管理全部量具与检具资产，支持批量编辑、打印与 Excel 导出",
            "Unified ledger across all gauges and fixtures with batch edit, print, and Excel export"
          );

  const statusMeta: Record<StatusFilter, { label: string; dot: string }> = {
    all: { label: t("全部状态", "All Status"), dot: "bg-zinc-400" },
    valid: { label: t("正常有效", "Valid"), dot: "bg-emerald-500" },
    warning: { label: t("即将到期", "Due Soon"), dot: "bg-amber-500" },
    expired: { label: t("已超期", "Expired"), dot: "bg-rose-500" },
    exempt: { label: t("免校归档", "Exempt"), dot: "bg-zinc-400" },
  };

  const closePrompt = (
    <CloseActionPromptModal
      open={closePromptOpen}
      onCancel={() => setClosePromptOpen(false)}
      onConfirm={async (action, remember) => {
        try {
          await api.performCloseAction(action, remember);
          setClosePromptOpen(false);
          if (remember) api.getSettings().then(setSettings).catch(() => {});
        } catch (err) {
          notify(String(err), "error");
        }
      }}
    />
  );

  // Prevent flashing main UI before initial auth status loads (adaptive luminous light / obsidian dark)
  if (booting) {
    return (
      <I18nProvider language={uiLanguage}>
        <div className="h-screen w-screen bg-white dark:bg-[#09090b] flex flex-col">
          <WindowTitleBar hideActions uiZoom={effectiveUiZoom} />
          <div className="flex-1 flex items-center justify-center">
            <div className="h-10 w-10 rounded-2xl bg-white dark:bg-white/[0.06] border border-zinc-200/80 dark:border-white/[0.08] shadow-tactile flex items-center justify-center animate-pulse">
              <div className="h-2.5 w-2.5 rounded-full bg-indigo-500/80" />
            </div>
          </div>
          {closePrompt}
        </div>
      </I18nProvider>
    );
  }

  // Block all UI & data rendering behind Remote Lock when active (hard/soft/dual/lease/unactivated/clock)
  if (remoteLock?.isBlocking) {
    return (
      <I18nProvider language={uiLanguage}>
        <div className="h-screen w-screen bg-white dark:bg-[#09090b] flex flex-col overflow-hidden">
          <WindowTitleBar minimalDragOnly hideActions uiZoom={effectiveUiZoom} />
          <RemoteLockOverlay
            status={remoteLock}
            authLockedUntil={auth.authLockedUntil}
            focusNonce={windowFocusNonce}
            onStatusUpdated={(next) => {
              setRemoteLock(next);
              if (!next.isBlocking) {
                void refreshAll();
              }
            }}
          />
          <GlassToaster
            side="bottom"
            align="end"
            offset={18}
            zIndex={220}
            title={isEn ? "Notifications" : "通知"}
            labels={{
              less: isEn ? "Show less" : "收起",
              clear: isEn ? "Clear" : "清空",
            }}
            aria-label={isEn ? "Notifications" : "系统通知"}
          >
            {(item) => <AppCustomToast item={item} />}
          </GlassToaster>
        </div>
      </I18nProvider>
    );
  }

  // Block all UI & data rendering behind the one-time mandatory TOTP access gate until verified
  if (auth.mandatoryTotpRequired) {
    return (
      <I18nProvider language={uiLanguage}>
        <div className="h-screen w-screen bg-white dark:bg-[#09090b] flex flex-col overflow-hidden">
          <WindowTitleBar minimalDragOnly hideActions uiZoom={effectiveUiZoom} />
          <MandatoryTotpOverlay
            required={auth.mandatoryTotpRequired}
            authLockedUntil={auth.authLockedUntil}
            focusNonce={windowFocusNonce}
            onUnlocked={(st) => {
              setAuth(st);
              void refreshAll();
            }}
          />
          <GlassToaster
            side="bottom"
            align="end"
            offset={18}
            zIndex={220}
            title={isEn ? "Notifications" : "通知"}
            labels={{
              less: isEn ? "Show less" : "收起",
              clear: isEn ? "Clear" : "清空",
            }}
            aria-label={isEn ? "Notifications" : "系统通知"}
          >
            {(item) => <AppCustomToast item={item} />}
          </GlassToaster>
        </div>
      </I18nProvider>
    );
  }

  const sidebarHidden = activeWorkspace === "workbench" && workbenchImmersive;
  const sidebarWidth = sidebarCollapsed ? 60 : 280;
  const showWorkspaceSurface = auth.isInitialized && !sidebarHidden;
  const onboardingActive = !auth.isInitialized || (onboardingPreviewOpen && !auth.isLocked);

  return (
    <I18nProvider language={uiLanguage}>
    <MorphTooltipProvider>
    <div className={cn(
      "relative flex h-screen w-screen flex-col overflow-hidden text-zinc-950 dark:text-zinc-50",
      showWorkspaceSurface ? "bg-[#f7f7f8] dark:bg-[#111114]" : "bg-white dark:bg-[#09090b]"
    )}>
      {showWorkspaceSurface && (
        <>
          <motion.div
            aria-hidden="true"
            data-glass-skip={onboardingActive ? "" : undefined}
            initial={false}
            animate={{ left: sidebarWidth }}
            transition={SPRING_SMOOTH}
            className="pointer-events-none absolute inset-y-0 right-0 rounded-tl-xl bg-white dark:bg-[#09090b] no-print"
          />
          {/* Single unified hairline border painted above workspace surfaces so opaque headers/tables never fragment the seam */}
          <motion.div
            aria-hidden="true"
            data-glass-skip={onboardingActive ? "" : undefined}
            initial={false}
            animate={{ left: sidebarWidth }}
            transition={SPRING_SMOOTH}
            className="pointer-events-none absolute inset-y-0 right-0 z-[25] rounded-tl-xl border-l border-zinc-200/85 dark:border-white/[0.09] no-print"
          />
        </>
      )}
      <WindowTitleBar
        minimalDragOnly={!auth.isInitialized}
        hideActions={auth.isLocked || onboardingPreviewOpen}
        blockActions={hostOverlayOpen}
        glassSkip={onboardingActive}
        sidebarCollapsed={sidebarCollapsed || sidebarHidden}
        sidebarWidth={sidebarHidden ? 0 : sidebarWidth}
        onToggleSidebar={toggleSidebar}
        uiZoom={effectiveUiZoom}
        rightActions={
          <>
            <UpdateTitleBarPopover
              availableUpdate={availableUpdate}
              updatingApp={updatingApp}
              updateProgress={updateProgress}
              disabled={hostOverlayOpen || !auth.isInitialized}
              onInstallUpdate={() => handleInstallUpdate()}
              onOpenUpdateSettings={() => openSettingsTab("update")}
            />
            <ThemeSwitcherButton
              theme={theme}
              disabled={hostOverlayOpen}
              buttonRef={themeToggleBtnRef}
              onCycleTheme={handleCycleTheme}
            />
            <WindowActionButton
              label={t("快速检索", "Quick Search")}
              disabled={hostOverlayOpen}
              onClick={() => setCommandOpen(true)}
            >
              <Search className="size-[15px]" />
            </WindowActionButton>
            {auth.isAdmin && (
              <WindowActionButton
                label={t("云端同步", "Cloud Sync")}
                tooltip={syncTooltip}
                disabled={hostOverlayOpen || syncing}
                tooltipDisabled={hostOverlayOpen}
                onClick={handleTitleBarSyncClick}
              >
                {syncing ? (
                  <Loader2 className="size-[15px] animate-spin text-indigo-500" />
                ) : (
                  <Cloud className={cn(
                    "size-[15px]",
                    syncNeedsAttention ? "text-rose-500"
                      : syncRemoteAhead ? "text-sky-500"
                        : syncReady && "text-indigo-500 dark:text-indigo-400"
                  )} />
                )}
                {syncReady && !syncing && (
                  <span aria-hidden="true" className={cn(
                    "absolute right-1 top-1 size-1.5 rounded-full ring-[1.5px] ring-white dark:ring-[#09090b]",
                    syncTone
                  )} />
                )}
              </WindowActionButton>
            )}
            <WindowActionButton
              label={t("锁定应用", "Lock App")}
              tooltip={auth.appLockEnabled ? t("立即锁定应用", "Lock App Now") : t("设置应用锁", "Set Up App Lock")}
              disabled={hostOverlayOpen}
              onClick={handleLock}
            >
              <Lock className="size-[15px]" />
            </WindowActionButton>
            {!auth.isAdmin && (
              <WindowActionButton
                label={t("管理员登录", "Admin Sign In")}
                disabled={hostOverlayOpen}
                onClick={() => setLoginModalOpen(true)}
              >
                <LogIn className="size-[15px]" />
              </WindowActionButton>
            )}
          </>
        }
      />

      {remoteLock?.isReadonly && (
        <RemoteLockReadonlyBanner
          status={remoteLock}
          onRefreshed={(next) => setRemoteLock(next)}
        />
      )}

      {/* First-Launch Intro Animation & Gradual Account Setup (or Settings Preview) */}
      {/* Rendered without AnimatePresence so Liquid Glass sweep View Transitions capture the live app immediately */}
      {!auth.isInitialized ? (
        <OnboardingSetup
          key="onboarding-setup"
          introStyle="swallow"
          defaultDocTitle={settings.docTitle}
          defaultDocCode={settings.docCode}
          onCompleted={(nextAuth, recoveryCodes) => {
            setAccountBg(loadAccountBg());
            setAuth(nextAuth);
            if (recoveryCodes && recoveryCodes.length > 0) {
              if (recoveryModalTimerRef.current !== null) {
                window.clearTimeout(recoveryModalTimerRef.current);
              }
              recoveryModalTimerRef.current = window.setTimeout(() => {
                recoveryModalTimerRef.current = null;
                setOnboardingRecoveryCodes(recoveryCodes);
              }, 1300);
            }
            // Defer background reload & toast (whose gatherPage would otherwise fight
            // the active sweep transition) until after the wave has cleared the screen.
            if (onboardingPostSweepTimerRef.current !== null) {
              window.clearTimeout(onboardingPostSweepTimerRef.current);
            }
            onboardingPostSweepTimerRef.current = window.setTimeout(() => {
              onboardingPostSweepTimerRef.current = null;
              refreshAll();
              toast<AppToastData>({
                title: isEn
                  ? `Welcome, ${nextAuth.username}`
                  : `欢迎使用，${nextAuth.username}`,
                description: nextAuth.totpEnabled
                  ? isEn
                    ? "Admin account and authenticator are ready"
                    : "管理员账号与动态口令均已就绪"
                  : isEn
                    ? "Admin workspace is ready"
                    : "本地台账管理员工作区已就绪",
                type: "success",
                data: {
                  kind: "account",
                  username: nextAuth.username,
                  badge: isEn ? "Admin" : "管理员",
                },
              });
            }, 950);
          }}
        />
      ) : onboardingPreviewStyle && !auth.isLocked ? (
        <OnboardingSetup
          key={`onboarding-preview-${onboardingPreviewStyle}`}
          introStyle={onboardingPreviewStyle}
          previewMode
          previewUsername={auth.username || settings.adminUsername}
          defaultDocTitle={settings.docTitle}
          defaultDocCode={settings.docCode}
          onCompleted={() => setOnboardingPreviewStyle(null)}
          onExitPreview={() => setOnboardingPreviewStyle(null)}
        />
      ) : null}

      {/* Main Desktop Shell (Hidden during print) */}
      {auth.isInitialized && (
        <motion.div
          data-glass-skip={onboardingActive ? "" : undefined}
          initial={false}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.32, ease: EASE_PRECISION }}
          className="relative flex min-h-0 flex-1 no-print"
        >
          {/* Collapsible desktop navigation sidebar */}
          <div
            className={cn(
              "relative shrink-0 h-full z-20",
              sidebarHidden ? "hidden" : "flex"
            )}
          >
          <motion.aside
            initial={false}
            animate={{ width: sidebarWidth }}
            transition={SPRING_SMOOTH}
            id="ledger-sidebar"
            className="flex h-full select-none flex-col overflow-hidden"
          >
            <div
              onMouseEnter={() => sidebarLogoRef.current?.flap()}
              onClick={() => sidebarLogoRef.current?.flap()}
              className={cn(
                "flex h-12 shrink-0 items-center whitespace-nowrap",
                sidebarCollapsed ? "justify-center" : "gap-2.5 px-4"
              )}
            >
              <InteractiveSwallowLogo
                ref={sidebarLogoRef}
                disableSelfHover
                className="size-7 text-zinc-950 dark:text-zinc-100"
                label={sidebarCollapsed ? "MuYbaby CALIBER" : undefined}
              />
              {!sidebarCollapsed && (
                <>
                  <span className="relative -top-0.5 text-xl font-bold leading-6 tracking-tight">
                    MuYbaby
                  </span>
                  <span className="inline-flex h-4 shrink-0 items-center rounded-[3px] bg-zinc-950 px-1.5 font-mono text-[10px] font-semibold leading-none tracking-wide text-white dark:bg-zinc-100 dark:text-zinc-950">
                    CALIBER
                  </span>
                </>
              )}
            </div>
            {/* Scrollable Navigation Groups (Dynamic Visibility & Custom Drag Order) */}
            <div
              className={cn(
                "min-h-0 flex-1 overflow-y-auto overflow-x-hidden pt-2 pb-2 space-y-4",
                sidebarCollapsed ? "px-2 scrollbar-none" : "px-3"
              )}
            >
              {(() => {
                const visibleGroups = sidebarNavConfig.groups
                  .filter((group) => group.visible)
                  .map((group) => ({
                    ...group,
                    visibleItems: group.items.filter((item) => item.visible),
                  }))
                  .filter((group) => group.visibleItems.length > 0);

                const categoryItemsMap = {
                  gauge: {
                    id: "gauge" as const,
                    label: t("仪器与量具", "Gauges"),
                    count: tabCounts.gauge,
                    icon: Gauge,
                  },
                  fixture: {
                    id: "fixture" as const,
                    label: t("尺寸检具", "Fixtures"),
                    count: tabCounts.fixture,
                    icon: Wrench,
                  },
                  all: {
                    id: "all" as const,
                    label: t("全部设备", "All Equipment"),
                    count: tabCounts.all,
                    icon: Layers,
                  },
                };

                const statusItemsMap = {
                  all: {
                    id: "all" as const,
                    label: t("全部状态", "All Status"),
                    count: stats.total,
                    dot: "bg-zinc-400 dark:bg-zinc-500",
                    alert: false,
                  },
                  valid: {
                    id: "valid" as const,
                    label: t("正常有效", "Valid"),
                    count: stats.valid,
                    dot: "bg-emerald-500",
                    alert: false,
                  },
                  warning: {
                    id: "warning" as const,
                    label: t("即将到期", "Due Soon"),
                    count: stats.warning,
                    dot: "bg-amber-500",
                    alert: stats.warning > 0,
                  },
                  expired: {
                    id: "expired" as const,
                    label: t("已超期", "Expired"),
                    count: stats.expired,
                    dot: "bg-rose-500",
                    alert: stats.expired > 0,
                  },
                  exempt: {
                    id: "exempt" as const,
                    label: t("免校归档", "Exempt"),
                    count: stats.exempt,
                    dot: "bg-zinc-300 dark:bg-zinc-600",
                    alert: false,
                  },
                };

                const readyToolsById = new Map(
                  WORKBENCH_TOOLS.filter((tool) => tool.status === "ready").map(
                    (tool) => [tool.id, tool]
                  )
                );

                return visibleGroups.map((group, groupIndex) => {
                  if (group.id === "categories") {
                    return (
                      <div key="group-categories">
                        {sidebarCollapsed ? (
                          groupIndex > 0 && (
                            <div className="mx-auto mb-2 h-px w-6 bg-zinc-200/90 dark:bg-white/[0.08]" />
                          )
                        ) : (
                          <div className="px-2.5 pb-1.5 text-xs font-medium tracking-wide text-zinc-500 dark:text-zinc-400">
                            {t("台账分类", "Categories")}
                          </div>
                        )}
                        <nav className={cn("space-y-0.5", sidebarCollapsed && "flex flex-col items-center")}>
                          {group.visibleItems.map((entry) => {
                            const item =
                              categoryItemsMap[
                                entry.id as keyof typeof categoryItemsMap
                              ];
                            if (!item) return null;
                            const active =
                              activeWorkspace === "ledger" && activeTab === item.id;
                            const Icon = item.icon;
                            const btn = (
                              <motion.button
                                key={item.id}
                                type="button"
                                whileTap={TAP_SCALE_SUBTLE}
                                transition={SPRING_SNAPPY}
                                onClick={() => {
                                  setActiveWorkspace("ledger");
                                  setWorkbenchImmersive(false);
                                  setActiveTab(item.id);
                                  setColumnFilters((prev) => ({
                                    ...prev,
                                    names: [],
                                    departments: [],
                                    serialNos: [],
                                    modelSpecs: [],
                                    locations: [],
                                    cycles: [],
                                  }));
                                }}
                                aria-label={item.label}
                                className={cn(
                                  "relative rounded-lg text-sm font-medium flex items-center transition-colors",
                                  sidebarCollapsed
                                    ? "h-9 w-9 justify-center"
                                    : "min-h-9 w-full justify-between gap-2 px-2.5 py-1.5",
                                  active
                                    ? "text-zinc-950 dark:text-white"
                                    : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 hover:bg-zinc-200/50 dark:hover:bg-white/[0.04]"
                                )}
                              >
                                {active && (
                                  <motion.span
                                    layoutId="sidebar-cat-pill"
                                    transition={SPRING_SNAPPY}
                                    className="absolute inset-0 rounded-lg bg-white dark:bg-white/[0.08] border border-zinc-200/85 dark:border-white/[0.08] shadow-tactile"
                                  />
                                )}
                                <span className="relative z-10 inline-flex min-w-0 items-center gap-2.5">
                                  <Icon
                                    className={cn(
                                      "size-4 shrink-0 transition-colors",
                                      active
                                        ? "text-zinc-900 dark:text-white"
                                        : "text-zinc-400 dark:text-zinc-500"
                                    )}
                                  />
                                  {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                                </span>
                                {!sidebarCollapsed && (
                                  <SlidingNumber
                                    value={item.count}
                                    className={cn(
                                      "relative z-10 font-mono text-[11px]",
                                      active
                                        ? "text-zinc-700 dark:text-zinc-200 font-semibold"
                                        : "text-zinc-400 dark:text-zinc-500"
                                    )}
                                  />
                                )}
                              </motion.button>
                            );

                            return sidebarCollapsed ? (
                              <MorphTooltip
                                key={item.id}
                                placement="right"
                                content={`${item.label} · ${item.count}`}
                              >
                                {btn}
                              </MorphTooltip>
                            ) : (
                              btn
                            );
                          })}
                        </nav>
                      </div>
                    );
                  }

                  if (group.id === "status") {
                    return (
                      <div key="group-status">
                        {sidebarCollapsed ? (
                          groupIndex > 0 && (
                            <div className="mx-auto mb-2 h-px w-6 bg-zinc-200/90 dark:bg-white/[0.08]" />
                          )
                        ) : (
                          <div className="px-2.5 pb-1.5 flex items-center justify-between text-xs font-medium tracking-wide text-zinc-500 dark:text-zinc-400">
                            <span>{t("效期状态", "Calibration Status")}</span>
                            <button
                              type="button"
                              onClick={() => openSettingsTab("alerts")}
                              className="font-mono normal-case text-[10px] hover:text-zinc-700 dark:hover:text-zinc-200 transition"
                              title={t("点击配置多级到期预警天数与颜色", "Configure expiry warning thresholds")}
                            >
                              {t(`预警 ≤${maxWarningDays}d`, `Warn ≤${maxWarningDays}d`)}
                            </button>
                          </div>
                        )}
                        <nav className={cn("space-y-0.5", sidebarCollapsed && "flex flex-col items-center")}>
                          {group.visibleItems.map((entry) => {
                            const st =
                              statusItemsMap[
                                entry.id as keyof typeof statusItemsMap
                              ];
                            if (!st) return null;
                            const active =
                              activeWorkspace === "ledger" && statusFilter === st.id;
                            const btn = (
                              <motion.button
                                key={st.id}
                                type="button"
                                whileTap={TAP_SCALE_SUBTLE}
                                transition={SPRING_SNAPPY}
                                onClick={() => {
                                  setActiveWorkspace("ledger");
                                  setWorkbenchImmersive(false);
                                  handleSelectStatusFilter(st.id);
                                }}
                                aria-label={`${st.label} (${st.count})`}
                                className={cn(
                                  "relative rounded-lg text-sm flex items-center transition-colors",
                                  sidebarCollapsed
                                    ? "h-8 w-10 justify-center"
                                    : "min-h-8 w-full justify-between gap-2 px-2.5 py-1",
                                  active
                                    ? "text-zinc-950 dark:text-white font-medium"
                                    : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 hover:bg-zinc-200/45 dark:hover:bg-white/[0.04]"
                                )}
                              >
                                {active && (
                                  <motion.span
                                    layoutId="sidebar-status-pill"
                                    transition={SPRING_SNAPPY}
                                    className="absolute inset-0 rounded-lg bg-white/95 dark:bg-white/[0.08] border border-zinc-200/80 dark:border-white/[0.08] shadow-hairline"
                                  />
                                )}
                                <span className="relative z-10 inline-flex items-center gap-2.5">
                                  <span
                                    className={cn(
                                      "rounded-full",
                                      sidebarCollapsed ? "h-2 w-2" : "h-1.5 w-1.5",
                                      st.dot
                                    )}
                                  />
                                  {!sidebarCollapsed && <span className="truncate">{st.label}</span>}
                                </span>
                                {!sidebarCollapsed ? (
                                  <span
                                    className={cn(
                                      "relative z-10 font-mono tabular-nums text-[11px]",
                                      st.id === "expired" && st.count > 0
                                        ? "px-1.5 py-0.2 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-400 font-semibold"
                                        : st.id === "warning" && st.count > 0
                                          ? "px-1.5 py-0.2 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold"
                                          : "text-zinc-400 dark:text-zinc-500"
                                    )}
                                  >
                                    <SlidingNumber value={st.count} />
                                  </span>
                                ) : st.alert ? (
                                  <span
                                    className={cn(
                                      "relative z-10 ml-1 text-[9.5px] font-mono tabular-nums font-semibold",
                                      st.id === "expired"
                                        ? "text-rose-600 dark:text-rose-400"
                                        : "text-amber-600 dark:text-amber-300"
                                    )}
                                  >
                                    {st.count > 99 ? "99+" : st.count}
                                  </span>
                                ) : null}
                              </motion.button>
                            );

                            return sidebarCollapsed ? (
                              <MorphTooltip
                                key={st.id}
                                placement="right"
                                content={`${st.label} · ${st.count} 台`}
                              >
                                {btn}
                              </MorphTooltip>
                            ) : (
                              btn
                            );
                          })}
                        </nav>
                      </div>
                    );
                  }

                  // Group: QI/QC Quality Workbench Tools
                  return (
                    <div key="group-workbench">
                      {sidebarCollapsed ? (
                        groupIndex > 0 && (
                          <div className="mx-auto mb-2 h-px w-6 bg-zinc-200/90 dark:bg-white/[0.08]" />
                        )
                      ) : (
                        <div className="px-2.5 pb-1.5 flex items-center justify-between text-xs font-medium tracking-wide text-zinc-500 dark:text-zinc-400">
                          <span>{t("QI / QC 工具台", "QI / QC Workbench")}</span>
                          {mountedWorkbenchTools.length > 0 && (
                            <span className="font-mono normal-case text-[10px] text-emerald-600 dark:text-emerald-400">
                              {t(
                                `${mountedWorkbenchTools.length} 运行中`,
                                `${mountedWorkbenchTools.length} active`
                              )}
                            </span>
                          )}
                        </div>
                      )}
                      <nav className={cn("space-y-0.5", sidebarCollapsed && "flex flex-col items-center")}>
                        {group.visibleItems.map((entry) => {
                          if (entry.id === "hub") {
                            const hubActive =
                              activeWorkspace === "workbench" &&
                              activeWorkbenchToolId === null;
                            const hubBtn = (
                              <motion.button
                                key="workbench-hub"
                                type="button"
                                whileTap={TAP_SCALE_SUBTLE}
                                transition={SPRING_SNAPPY}
                                onClick={openWorkbenchHub}
                                aria-label="QI/QC 工具台"
                                className={cn(
                                  "relative rounded-lg text-sm font-medium flex items-center transition-colors",
                                  sidebarCollapsed
                                    ? "h-9 w-9 justify-center"
                                    : "min-h-9 w-full justify-between gap-2 px-2.5 py-1.5",
                                  hubActive
                                    ? "text-zinc-950 dark:text-white"
                                    : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 hover:bg-zinc-200/50 dark:hover:bg-white/[0.04]"
                                )}
                              >
                                {hubActive && (
                                  <motion.span
                                    layoutId="sidebar-workbench-pill"
                                    transition={SPRING_SNAPPY}
                                    className="absolute inset-0 rounded-lg bg-white dark:bg-white/[0.08] border border-zinc-200/85 dark:border-white/[0.08] shadow-tactile"
                                  />
                                )}
                                <span className="relative z-10 inline-flex min-w-0 items-center gap-2.5">
                                  <LayoutGrid
                                    className={cn(
                                      "size-4 shrink-0 transition-colors",
                                      hubActive
                                        ? "text-indigo-600 dark:text-indigo-400"
                                        : "text-zinc-400 dark:text-zinc-500"
                                    )}
                                  />
                                  {!sidebarCollapsed && (
                                    <span>{t("工具台总览", "Workbench Hub")}</span>
                                  )}
                                </span>
                                {!sidebarCollapsed && (
                                  <span className="relative z-10 font-mono text-[10.5px] text-zinc-400 dark:text-zinc-500">
                                    {readyToolsById.size}
                                  </span>
                                )}
                              </motion.button>
                            );

                            return sidebarCollapsed ? (
                              <MorphTooltip
                                key="workbench-hub-tip"
                                placement="right"
                                content="QI / QC 工具台总览"
                              >
                                {hubBtn}
                              </MorphTooltip>
                            ) : (
                              hubBtn
                            );
                          }

                          const tool = readyToolsById.get(entry.id);
                          if (!tool) return null;
                          const active =
                            activeWorkspace === "workbench" &&
                            activeWorkbenchToolId === tool.id;
                          const running = mountedWorkbenchTools.includes(tool.id);
                          const Icon = tool.icon;
                          const btn = (
                            <motion.button
                              key={tool.id}
                              type="button"
                              whileTap={TAP_SCALE_SUBTLE}
                              transition={SPRING_SNAPPY}
                              onClick={() => launchWorkbenchTool(tool.id)}
                              aria-label={tool.shortName}
                              className={cn(
                                "relative rounded-lg text-sm font-medium flex items-center transition-colors",
                                sidebarCollapsed
                                  ? "h-9 w-9 justify-center"
                                  : "min-h-9 w-full justify-between gap-2 px-2.5 py-1.5",
                                active
                                  ? "text-zinc-950 dark:text-white"
                                  : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 hover:bg-zinc-200/50 dark:hover:bg-white/[0.04]"
                              )}
                            >
                              {active && (
                                <motion.span
                                  layoutId="sidebar-workbench-pill"
                                  transition={SPRING_SNAPPY}
                                  className="absolute inset-0 rounded-lg bg-white dark:bg-white/[0.08] border border-zinc-200/85 dark:border-white/[0.08] shadow-tactile"
                                />
                              )}
                              <span className="relative z-10 inline-flex min-w-0 items-center gap-2.5">
                                <Icon
                                  className="size-4 shrink-0 transition-colors"
                                  style={{ color: active ? tool.accent : undefined }}
                                />
                                {!sidebarCollapsed && (
                                  <span className="truncate">{tool.shortName}</span>
                                )}
                              </span>
                              {running && (
                                <span
                                  className={cn(
                                    "relative z-10 rounded-full bg-emerald-500 shrink-0",
                                    sidebarCollapsed
                                      ? "absolute top-1.5 right-1.5 h-1.5 w-1.5"
                                      : "h-1.5 w-1.5"
                                  )}
                                  title="工具运行中"
                                />
                              )}
                            </motion.button>
                          );

                          return sidebarCollapsed ? (
                            <MorphTooltip
                              key={tool.id}
                              placement="right"
                              content={`${tool.name}${running ? " · 运行中" : ""}`}
                            >
                              {btn}
                            </MorphTooltip>
                          ) : (
                            btn
                          );
                        })}
                      </nav>
                    </div>
                  );
                });
              })()}
            </div>

            <SidebarAccountMenu
              collapsed={sidebarCollapsed}
              disabled={hostOverlayOpen}
              username={auth.isAdmin ? auth.username : undefined}
              avatarUrl={auth.isAdmin ? avatarDataUrl : ""}
              hasUpdate={Boolean(availableUpdate?.hasUpdate)}
              onSettings={() => openSettingsTab("appearance")}
              onFeedback={handleOpenFeedback}
              onSignOut={handleLogout}
              onSignIn={() => setLoginModalOpen(true)}
            />
          </motion.aside>
          </div>

          <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
          {/* Main Workspace Canvas (Ledger, supports direct .xlsx drag-and-drop import for admins) */}
          <div
            ref={ledgerDropRef}
            onDragOver={handleLedgerDragOver}
            onDragLeave={handleLedgerDragLeave}
            onDrop={handleLedgerDrop}
            className={cn(
              "relative flex-1 flex-col min-w-0",
              activeWorkspace === "ledger" ? "flex" : "hidden"
            )}
          >
            {/* Direct .xlsx Drag-and-Drop Overlay */}
            <AnimatePresence>
              {ledgerDraggingExcel && (
                <motion.div
                  key="ledger-drop-overlay"
                  initial={{ opacity: 0, scale: 0.99 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.99 }}
                  transition={{ duration: 0.16 }}
                  className="pointer-events-none absolute inset-3 z-40 rounded-xl border-2 border-dashed border-emerald-500/75 bg-white/90 dark:bg-[#09090b]/90 backdrop-blur-md flex flex-col items-center justify-center gap-2.5 shadow-modal-light dark:shadow-elevated"
                >
                  <div className="h-12 w-12 rounded-2xl bg-emerald-500/12 border border-emerald-500/25 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
                    <FileSpreadsheet className="h-6 w-6" />
                  </div>
                  <div className="text-sm font-semibold text-zinc-900 dark:text-white">
                    {t("松开即可导入 Excel 台账 (.xlsx)", "Drop .xlsx File to Import")}
                  </div>
                  <div className="text-xs text-zinc-500 dark:text-zinc-400">
                    {t("自动识别量具与检具工作表并预览核对", "Automatically parses Gauges & Fixtures sheets for preview")}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <div className="shrink-0 bg-white dark:bg-[#09090b]">
              {/* 1. Editorial Page Header + Right Actions */}
              <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2.5 px-7 pt-[18px] pb-3.5">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <h1 className="text-[22px] sm:text-[23px] font-bold tracking-[-0.025em] leading-[1.2] text-zinc-950 dark:text-zinc-50 truncate">
                      {activeHeading}
                    </h1>
                    <span className="shrink-0 px-2 py-0.5 rounded-md bg-zinc-100/95 dark:bg-white/[0.06] border border-zinc-200/60 dark:border-white/[0.06] text-[11px] font-mono font-medium text-zinc-600 dark:text-zinc-300">
                      <SlidingNumber value={filteredInstruments.length} />
                    </span>
                    {!auth.isAdmin && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-zinc-200/80 dark:border-white/[0.08] bg-zinc-100/85 dark:bg-white/[0.06] px-2 py-0.5 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                        <Eye className="h-3 w-3" />
                        <span>{t("只读模式", "Read-only")}</span>
                      </span>
                    )}
                  </div>
                  <p className="text-[12.5px] leading-snug text-zinc-500 dark:text-zinc-400 truncate">
                    {activeSubtitle}
                  </p>
                </div>

                {(() => {
                  const showImportButton = Boolean(settings.showImportButton);
                  const hasAlerts = alertSummary.totalAlertCount > 0;
                  const alertColor =
                    alertSummary.highestSeverityColor || "#10b981";
                  const alertVisuals = getThresholdVisuals(alertColor);

                  const alertButton = (
                    <motion.button
                      type="button"
                      whileTap={TAP_SCALE}
                      transition={SPRING_SNAPPY}
                      onMouseEnter={() => setBellHovered(true)}
                      onMouseLeave={() => setBellHovered(false)}
                      onClick={() => openAlertModal()}
                      style={hasAlerts ? alertVisuals.cssVars : undefined}
                      aria-label={t("到期预警", "Expiry Alerts")}
                      className={cn(
                        "inline-flex h-8 items-center justify-center rounded-md text-xs font-medium transition-colors hover:bg-zinc-100 dark:hover:bg-white/[0.07] cursor-pointer",
                        compactToolbar ? "w-8" : "gap-1.5 px-2",
                        hasAlerts
                          ? "text-[var(--tier-text)] dark:text-[var(--tier-text-dark)]"
                          : "text-zinc-700 dark:text-zinc-200"
                      )}
                    >
                      <span className="relative flex items-center justify-center">
                        <AnimatedBellIcon
                          hasAlerts={hasAlerts}
                          alertCount={alertSummary.totalAlertCount}
                          hovered={bellHovered}
                        />
                        {hasAlerts && (
                          <span
                            className="animate-ping absolute -top-0.5 -right-0.5 h-1.5 w-1.5 rounded-full opacity-75"
                            style={{ backgroundColor: alertColor }}
                          />
                        )}
                      </span>
                      {!compactToolbar && <span>{t("到期预警", "Alerts")}</span>}
                      {!compactToolbar && hasAlerts && (
                        <span
                          className="px-1.5 py-0.2 rounded-full text-[10.5px] font-mono tabular-nums font-semibold text-white"
                          style={{ backgroundColor: alertColor }}
                        >
                          <SlidingNumber value={alertSummary.totalAlertCount} />
                        </span>
                      )}
                    </motion.button>
                  );

                  const importButton = (
                    <motion.button
                      type="button"
                      whileTap={TAP_SCALE}
                      transition={SPRING_SNAPPY}
                      onClick={() => setImportModalOpen(true)}
                      aria-label={t("导入 Excel", "Import Excel")}
                      className={cn(
                        "inline-flex h-8 items-center justify-center rounded-md text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-white/[0.07] cursor-pointer",
                        compactToolbar ? "w-8" : "gap-1.5 px-2"
                      )}
                    >
                      <Upload className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                      {!compactToolbar && <span>{t("导入", "Import")}</span>}
                    </motion.button>
                  );

                  const exportTriggerBtn = (
                    <motion.button
                      type="button"
                      disabled={exportStatus === "loading"}
                      whileTap={exportStatus === "loading" ? undefined : TAP_SCALE}
                      transition={SPRING_SNAPPY}
                      onClick={(e) => {
                        e.stopPropagation();
                        setExportMenuOpen((v) => !v);
                      }}
                      aria-label={t("导出 Excel", "Export Excel")}
                      aria-expanded={exportMenuOpen}
                      className={cn(
                        "inline-flex h-8 items-center justify-center rounded-md border text-xs font-medium transition-colors cursor-pointer disabled:cursor-wait",
                        compactToolbar ? "w-8" : "gap-1.5 px-2",
                        exportStatus === "success"
                          ? "bg-emerald-500/10 dark:bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300"
                          : exportMenuOpen
                            ? "border-zinc-200 bg-zinc-100 text-zinc-700 dark:border-white/[0.1] dark:bg-white/[0.08] dark:text-zinc-200"
                            : "border-transparent text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-white/[0.07]"
                      )}
                    >
                      <AnimatePresence mode="wait" initial={false}>
                        {exportStatus === "loading" ? (
                          <motion.span
                            key="exp-load"
                            initial={{ opacity: 0, scale: 0.8 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.8 }}
                            transition={{ duration: 0.14 }}
                            className="inline-flex items-center gap-1.5"
                          >
                            <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-600 dark:text-emerald-400" />
                            {!compactToolbar && (
                              <span>{t("导出中...", "Exporting...")}</span>
                            )}
                          </motion.span>
                        ) : exportStatus === "success" ? (
                          <motion.span
                            key="exp-ok"
                            initial={{ opacity: 0, scale: 0.75 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.8 }}
                            transition={SPRING_SNAPPY}
                            className="inline-flex items-center gap-1.5"
                          >
                            <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                            {!compactToolbar && <span>{t("已导出", "Exported")}</span>}
                          </motion.span>
                        ) : (
                          <motion.span
                            key="exp-idle"
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            transition={{ duration: 0.12 }}
                            className="inline-flex items-center gap-1.5"
                          >
                            <Download className="h-3.5 w-3.5 text-zinc-600 dark:text-zinc-300" />
                            {!compactToolbar && <span>{t("导出", "Export")}</span>}
                          </motion.span>
                        )}
                      </AnimatePresence>
                      {!compactToolbar && (
                        <motion.span
                          animate={{ rotate: exportMenuOpen ? 180 : 0 }}
                          transition={SPRING_SNAPPY}
                          className="flex items-center"
                        >
                          <ChevronDown className="h-3 w-3 text-zinc-400" />
                        </motion.span>
                      )}
                    </motion.button>
                  );

                  const printButton = (
                    <motion.button
                      type="button"
                      whileTap={TAP_SCALE}
                      transition={SPRING_SNAPPY}
                      onClick={() => handlePrint()}
                      aria-label={t("打印台账", "Print Ledger")}
                      className={cn(
                        "inline-flex h-8 items-center justify-center rounded-md text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-white/[0.07] cursor-pointer",
                        compactToolbar ? "w-8" : "gap-1.5 px-2"
                      )}
                    >
                      <Printer className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                      {!compactToolbar && <span>{t("打印", "Print")}</span>}
                    </motion.button>
                  );

                  const addButton = (
                    <motion.button
                      type="button"
                      whileTap={TAP_SCALE}
                      transition={SPRING_SNAPPY}
                      onPointerDown={(event) => {
                        if (compactToolbar && event.pointerType === "touch") {
                          event.currentTarget.firstElementChild?.setAttribute("data-sheen-active", "");
                        }
                      }}
                      onClick={openCreateDrawer}
                      aria-label={t("新增设备", "Add Item")}
                      className={cn(
                        "ml-1 inline-flex h-8 items-center justify-center rounded-md text-xs font-medium text-white transition-colors dark:text-zinc-950 cursor-pointer",
                        compactToolbar
                          ? "group w-8"
                          : "btn-sheen gap-1.5 bg-zinc-900 px-2.5 hover:bg-zinc-800 dark:bg-white dark:hover:bg-zinc-200"
                      )}
                    >
                      {compactToolbar ? (
                        <span
                          className="btn-sheen inline-flex size-6 items-center justify-center rounded-md bg-zinc-900 transition-colors group-hover:bg-zinc-800 dark:bg-white dark:group-hover:bg-zinc-200"
                          onAnimationEnd={(event) => event.currentTarget.removeAttribute("data-sheen-active")}
                        >
                          <Plus className="size-3.5" />
                        </span>
                      ) : (
                        <>
                          <Plus className="size-3.5" />
                          <span>{t("新增设备", "Add Item")}</span>
                        </>
                      )}
                    </motion.button>
                  );

                  return (
                    <div className="flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1 whitespace-nowrap">
                      {compactToolbar ? (
                        <MorphTooltip
                          placement="bottom"
                          content={
                            hasAlerts
                              ? t(
                                  `到期预警 (${alertSummary.totalAlertCount})`,
                                  `Expiry Alerts (${alertSummary.totalAlertCount})`
                                )
                              : t("到期预警", "Expiry Alerts")
                          }
                        >
                          {alertButton}
                        </MorphTooltip>
                      ) : (
                        alertButton
                      )}

                      {auth.isAdmin &&
                        showImportButton &&
                        (compactToolbar ? (
                          <MorphTooltip
                            placement="bottom"
                            content={t("导入 Excel (.xlsx)", "Import Excel (.xlsx)")}
                          >
                            {importButton}
                          </MorphTooltip>
                        ) : (
                          importButton
                        ))}

                      {/* Export Menu with Download Icon & Loading -> Success Micro-Morph */}
                      <div className="relative">
                        {compactToolbar ? (
                          <MorphTooltip
                            placement="bottom"
                            content={
                              exportStatus === "loading"
                                ? t("正在导出...", "Exporting...")
                                : exportStatus === "success"
                                  ? t("导出完成", "Exported")
                                  : t("导出 Excel", "Export Excel")
                            }
                          >
                            {exportTriggerBtn}
                          </MorphTooltip>
                        ) : (
                          exportTriggerBtn
                        )}

                        <AnimatePresence>
                          {exportMenuOpen && (
                            <motion.div
                              {...POPOVER_MOTION}
                              style={{ transformOrigin: "top right" }}
                              onClick={(e) => e.stopPropagation()}
                              className="absolute right-0 mt-1.5 w-52 rounded-xl bg-white dark:bg-[#16161b] border border-zinc-200/90 dark:border-white/[0.11] shadow-modal-light dark:shadow-popover p-1 z-40"
                            >
                              <button
                                type="button"
                                onClick={() => handleExportExcel("all")}
                                className="w-full px-3 py-2 rounded-lg text-left text-xs text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100/90 dark:hover:bg-white/[0.06] flex items-center justify-between gap-2 transition-colors"
                              >
                                <span className="inline-flex items-center gap-2 font-medium">
                                  <Download className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                  <span>{t("导出全部 (.xlsx)", "Export All (.xlsx)")}</span>
                                </span>
                                <InfoTip
                                  content={t(
                                    `按 ${settings.docCode} 标准双台账格式导出`,
                                    `Export using ${settings.docCode} standard dual-sheet template`
                                  )}
                                />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleExportExcel("filtered")}
                                className="w-full px-3 py-2 rounded-lg text-left text-xs text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100/90 dark:hover:bg-white/[0.06] flex items-center gap-2 transition-colors"
                              >
                                <Download className="h-3.5 w-3.5 text-indigo-500 shrink-0" />
                                <span className="font-medium">
                                  {t(
                                    `导出当前视图 (${filteredInstruments.length})`,
                                    `Export Current View (${filteredInstruments.length})`
                                  )}
                                </span>
                              </button>
                              {selectedInstruments.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => handleExportExcel("selected")}
                                  className="w-full px-3 py-2 rounded-lg text-left text-xs text-indigo-600 dark:text-indigo-300 hover:bg-indigo-500/10 flex items-center gap-2 transition-colors"
                                >
                                  <Download className="h-3.5 w-3.5 shrink-0" />
                                  <span className="font-medium">
                                    {t(
                                      `导出已选设备 (${selectedInstruments.length})`,
                                      `Export Selected (${selectedInstruments.length})`
                                    )}
                                  </span>
                                </button>
                              )}
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>

                      {compactToolbar ? (
                        <MorphTooltip
                          placement="bottom"
                          content={t("打印台账", "Print Ledger")}
                        >
                          {printButton}
                        </MorphTooltip>
                      ) : (
                        printButton
                      )}

                      {auth.isAdmin &&
                        (compactToolbar ? (
                          <MorphTooltip
                            placement="bottom"
                            content={t("新增设备", "Add Item")}
                          >
                            {addButton}
                          </MorphTooltip>
                        ) : (
                          addButton
                        ))}
                    </div>
                  );
                })()}
              </header>

              {/* 2. Pill Search, Selectors & Calibration Method Segmented Strip */}
              <div className="flex flex-wrap items-center gap-2 px-7 pb-3">
                <div className="flex min-w-0 flex-[1_1_22rem] flex-wrap items-center gap-2">
                  {/* Pill Inline Search */}
                  <SearchField
                    pill
                    value={searchQuery}
                    onChange={setSearchQuery}
                    placeholder={t("搜索名称、编号、规格、位置...", "Search name, serial, spec, location...")}
                    icon={<Search className="h-3.5 w-3.5" />}
                    className="h-[34px] min-w-[10.5rem] max-w-sm flex-1 bg-[#fafafa] hover:bg-white focus-within:bg-white shadow-none dark:bg-white/[0.04] dark:focus-within:bg-white/[0.06]"
                  />

                  {/* Pill Department Select (synced with multi-select column filter) */}
                  <PrecisionSelect
                    pill
                    value={
                      columnFilters.departments.length === 0
                        ? "all"
                        : columnFilters.departments.length === 1
                          ? columnFilters.departments[0]
                          : "__multi__"
                    }
                    onChange={(val) => {
                      if (val === "__multi__") return;
                      handleUpdateColumnFilters({
                        departments: val === "all" ? [] : [val],
                      });
                    }}
                    options={[
                      ...(columnFilters.departments.length > 1
                        ? [
                            {
                              value: "__multi__",
                              label: t(
                                `已选 ${columnFilters.departments.length} 个部门`,
                                `${columnFilters.departments.length} Depts`
                              ),
                            },
                          ]
                        : []),
                      { value: "all", label: t("全部部门", "All Depts") },
                      ...departmentOptions.map((d) => ({ value: d, label: d })),
                      { value: "__empty__", label: t("未填部门", "Unassigned") },
                    ]}
                    className="h-[34px] min-w-[7rem] max-w-[10rem] bg-[#fafafa] shadow-none dark:bg-white/[0.04]"
                  />

                  {/* Pill Sort Select */}
                  <PrecisionSelect
                    pill
                    value={sortMode}
                    onChange={(v) => setSortMode(v as SortMode)}
                    icon={<ArrowUpDown className="h-3 w-3" />}
                    options={[
                      { value: "seq", label: t("默认序号", "Default Order") },
                      { value: "expiry", label: t("到期日优先", "Due Soonest") },
                      { value: "name", label: t("名称排序", "By Name") },
                      { value: "serial", label: t("编号排序", "By Serial No.") },
                    ]}
                    className="h-[34px] min-w-[8.75rem] bg-[#fafafa] shadow-none dark:bg-white/[0.04]"
                  />

                  <AnimatePresence>
                    {statusFilter !== "all" && (
                      <motion.button
                        key="status-chip"
                        type="button"
                        initial={{ opacity: 0, scale: 0.88, x: -4 }}
                        animate={{ opacity: 1, scale: 1, x: 0 }}
                        exit={{ opacity: 0, scale: 0.88, x: -4 }}
                        whileTap={TAP_SCALE}
                        transition={SPRING_SNAPPY}
                        onClick={() => handleSelectStatusFilter("all")}
                        title={t("清除效期状态筛选", "Clear Status Filter")}
                        className="inline-flex h-[34px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-zinc-100 px-3 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-200/80 dark:bg-white/[0.08] dark:text-zinc-200 dark:hover:bg-white/[0.14]"
                      >
                        <span
                          className={cn(
                            "h-1.5 w-1.5 rounded-full",
                            statusMeta[statusFilter].dot
                          )}
                        />
                        <span>{statusMeta[statusFilter].label}</span>
                        <X className="h-3 w-3 text-zinc-400" />
                      </motion.button>
                    )}

                    {hasActiveFilters && (
                      <motion.button
                        key="reset-filters-btn"
                        type="button"
                        initial={{ opacity: 0, scale: 0.9 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.9 }}
                        whileTap={TAP_SCALE}
                        transition={SPRING_SNAPPY}
                        onClick={resetAllFilters}
                        className="h-[34px] shrink-0 whitespace-nowrap rounded-full bg-zinc-100 px-3 text-xs font-medium text-zinc-600 transition-colors hover:bg-zinc-200/80 hover:text-zinc-950 dark:bg-white/[0.08] dark:text-zinc-300 dark:hover:bg-white/[0.14] dark:hover:text-white"
                      >
                        {t("重置筛选", "Reset Filters")}
                      </motion.button>
                    )}
                  </AnimatePresence>
                </div>

                <div
                  role="group"
                  aria-label={t("校验方式", "Calibration Method")}
                  className="ml-auto inline-flex shrink-0 items-center gap-0.5 rounded-[9px] border border-zinc-200/55 bg-zinc-200/60 p-[3px] dark:border-white/[0.06] dark:bg-white/[0.06]"
                >
                  {(
                    [
                      { id: "all", label: t("全部方式", "All") },
                      { id: "external", label: t("外校", "External") },
                      { id: "internal", label: t("内校", "Internal") },
                      { id: "exempt", label: t("免校", "Exempt") },
                    ] as const
                  ).map((item) => {
                    const active = calTypeFilter === item.id;
                    return (
                      <motion.button
                        key={item.id}
                        type="button"
                        aria-pressed={active}
                        whileTap={TAP_SCALE_SUBTLE}
                        onClick={() => setCalTypeFilter(item.id)}
                        className={cn(
                          "relative h-[26px] whitespace-nowrap rounded-[6px] px-2.5 text-[11.5px] font-medium transition-colors",
                          active
                            ? "font-semibold text-zinc-950 dark:text-white"
                            : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200"
                        )}
                      >
                        {active && (
                          <motion.span
                            layoutId="cal-type-pill"
                            transition={SPRING_SNAPPY}
                            className="absolute inset-0 rounded-[6px] border border-zinc-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.07)] dark:border-white/[0.1] dark:bg-white/[0.13] dark:shadow-none"
                          />
                        )}
                        <span className="relative z-10">{item.label}</span>
                      </motion.button>
                    );
                  })}
                </div>
              </div>

              {/* 3. Full-bleed Expiry Filter Strip with unified hairline bottom rule */}
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-zinc-100 px-7 pb-2.5 dark:border-white/[0.06]">
                <div
                  role="group"
                  aria-label={t("到期筛选", "Due Window")}
                  className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1.5"
                >
                  <span className="mr-1 inline-flex h-7 shrink-0 select-none items-center gap-1.5 whitespace-nowrap text-[11.5px] font-medium text-zinc-500 dark:text-zinc-400">
                    <CalendarClock className="h-3.5 w-3.5" />
                    <span>{t("到期筛选", "Due Window")}</span>
                  </span>

                  <motion.button
                    type="button"
                    whileTap={TAP_SCALE}
                    transition={SPRING_SNAPPY}
                    onClick={() => handleSelectExpiryFilter("all")}
                    aria-pressed={expiryFilter === "all"}
                    className={cn(
                      "relative inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-transparent px-2.5 text-[11.5px] font-medium transition-colors",
                      expiryFilter === "all"
                        ? "text-zinc-950 dark:text-zinc-50"
                        : "text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.07] dark:hover:text-zinc-100"
                    )}
                  >
                    {expiryFilter === "all" && (
                      <motion.span
                        layoutId="expiry-filter-pill"
                        transition={SPRING_SNAPPY}
                        className="absolute inset-0 rounded-full bg-zinc-100 dark:bg-white/[0.1]"
                      />
                    )}
                    <span className="relative z-10">{t("全部", "All")}</span>
                  </motion.button>

                  {descThresholds.map((tier) => {
                    const visuals = getThresholdVisuals(tier.color);
                    const active = expiryFilter === tier.days;
                    const count = expiryFilterCounts.byDays[tier.days] ?? 0;
                    return (
                      <motion.button
                        key={tier.id}
                        type="button"
                        whileTap={TAP_SCALE}
                        transition={SPRING_SNAPPY}
                        onClick={() =>
                          handleSelectExpiryFilter(active ? "all" : tier.days)
                        }
                        style={visuals.cssVars}
                        aria-pressed={active}
                        className={cn(
                          "relative inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-transparent px-2.5 text-[11.5px] font-medium transition-colors",
                          active
                            ? "text-[var(--tier-text)] dark:text-[var(--tier-text-dark)]"
                            : "text-zinc-600 hover:bg-[var(--tier-bg)] dark:text-zinc-300 dark:hover:bg-[var(--tier-bg-dark)]"
                        )}
                        title={t(
                          `筛选未来 ${tier.days} 天内到期的设备（${tier.label}）`,
                          `Filter equipment due within ${tier.days} days (${tier.label})`
                        )}
                      >
                        {active && (
                          <motion.span
                            layoutId="expiry-filter-pill"
                            transition={SPRING_SNAPPY}
                            className="absolute inset-0 rounded-full border border-[var(--tier-border)] bg-[var(--tier-bg)] dark:border-[var(--tier-border-dark)] dark:bg-[var(--tier-bg-dark)]"
                          />
                        )}
                        <span
                          className="relative z-10 h-1.5 w-1.5 rounded-full shrink-0"
                          style={{ backgroundColor: visuals.hex }}
                        />
                        <span className="relative z-10">{t(`${tier.days}天内`, `≤${tier.days}d`)}</span>
                        <SlidingNumber
                          value={count}
                          className={cn(
                            "relative z-10 font-mono text-[10.5px] tabular-nums",
                            active
                              ? "font-semibold"
                              : count > 0
                                ? "text-zinc-500 dark:text-zinc-400"
                                : "text-zinc-300 dark:text-zinc-600"
                          )}
                        />
                      </motion.button>
                    );
                  })}

                  <motion.button
                    type="button"
                    whileTap={TAP_SCALE}
                    transition={SPRING_SNAPPY}
                    onClick={() =>
                      handleSelectExpiryFilter(
                        expiryFilter === "expired" ? "all" : "expired"
                      )
                    }
                    className={cn(
                      "relative inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-transparent px-2.5 text-[11.5px] font-medium transition-colors",
                      expiryFilter === "expired"
                        ? "text-rose-700 dark:text-rose-300"
                        : "text-zinc-600 hover:bg-rose-500/[0.07] dark:text-zinc-300 dark:hover:bg-rose-500/[0.12]"
                    )}
                    aria-pressed={expiryFilter === "expired"}
                    title={t("筛选已超过下次检验日期的设备", "Filter equipment past its next calibration date")}
                  >
                    {expiryFilter === "expired" && (
                      <motion.span
                        layoutId="expiry-filter-pill"
                        transition={SPRING_SNAPPY}
                        className="absolute inset-0 rounded-full border border-rose-500/25 bg-rose-500/[0.09] dark:border-rose-500/35 dark:bg-rose-500/[0.15]"
                      />
                    )}
                    <span className="relative z-10 h-1.5 w-1.5 rounded-full bg-rose-500 shrink-0" />
                    <span className="relative z-10">{t("已超期", "Expired")}</span>
                    <SlidingNumber
                      value={expiryFilterCounts.expired}
                      className={cn(
                        "relative z-10 font-mono text-[10.5px] tabular-nums",
                        expiryFilterCounts.expired > 0
                          ? "text-rose-600 dark:text-rose-400 font-semibold"
                          : "text-zinc-300 dark:text-zinc-600"
                      )}
                    />
                  </motion.button>
                  <motion.button
                    type="button"
                    whileTap={TAP_SCALE}
                    onClick={() => openSettingsTab("alerts")}
                    className="inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[11.5px] font-medium text-zinc-500 transition-colors hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.07] dark:hover:text-zinc-100"
                    aria-label={t("预警设置", "Alert Settings")}
                    title={t("预警设置", "Alert Settings")}
                  >
                    <SlidersHorizontal className="h-3 w-3" />
                    <span className="hidden min-[1160px]:inline">{t("预警设置", "Alert Rules")}</span>
                  </motion.button>
                </div>
              </div>
            </div>

            {/* Virtualized Precision Data Table Area */}
            {loading ? (
              <div className="flex-1 flex flex-col items-center justify-center gap-2 text-xs text-zinc-400">
                <div className="h-5 w-5 rounded-full border-2 border-zinc-300 dark:border-zinc-700 border-t-zinc-900 dark:border-t-white animate-spin" />
                <span>{t("加载中...", "Loading...")}</span>
              </div>
            ) : instruments.length === 0 ? (
              <div className="flex-1 flex items-center justify-center p-8">
                <div className="text-center max-w-sm space-y-3">
                  <div className="h-11 w-11 rounded-xl bg-zinc-100 dark:bg-white/[0.06] flex items-center justify-center mx-auto text-zinc-500 dark:text-zinc-400">
                    <FileSpreadsheet className="h-5 w-5" />
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-[14px] font-semibold text-zinc-950 dark:text-zinc-50">
                      {t("还没有登记任何设备记录", "No Equipment Records Yet")}
                    </h3>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      {t(
                        "支持直接拖入 .xlsx 台账文件批量导入，或手动新增设备档案。",
                        "Drag and drop an .xlsx file to import in batch, or add a new record manually."
                      )}
                    </p>
                  </div>
                  <div className="flex items-center justify-center gap-2 pt-1.5">
                    {auth.isAdmin ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setImportModalOpen(true)}
                          className="btn-tactile inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-zinc-100 hover:bg-zinc-200/80 dark:bg-white/[0.08] dark:hover:bg-white/[0.14] text-zinc-800 dark:text-zinc-100 text-xs font-medium transition-colors"
                        >
                          <Upload className="h-3.5 w-3.5" />
                          <span>{t("导入 Excel", "Import Excel")}</span>
                        </button>
                        <button
                          type="button"
                          onClick={openCreateDrawer}
                          className="btn-sheen btn-tactile inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-zinc-900 hover:bg-zinc-800 dark:bg-white dark:hover:bg-zinc-200 shadow-tactile-primary text-white dark:text-zinc-950 text-xs font-medium transition-colors"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>{t("新增设备", "Add Item")}</span>
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setLoginModalOpen(true)}
                        className="btn-sheen btn-tactile inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-zinc-900 hover:bg-zinc-800 dark:bg-white dark:hover:bg-zinc-200 shadow-tactile-primary text-white dark:text-zinc-950 text-xs font-medium transition-colors"
                      >
                        <LogIn className="h-3.5 w-3.5" />
                        <span>{t("登录", "Sign In")}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <VirtualInstrumentTable
                items={pagedInstruments}
                statusById={statusById}
                activeTab={activeTab}
                isAdmin={auth.isAdmin}
                activeInstrumentId={
                  drawerOpen ? (editingInstrument?.id ?? null) : null
                }
                selectedIds={selectedIds}
                selectAllLabel={
                  isShowAll
                    ? t("全选当前列表", "Select all listed")
                    : t("全选当前页", "Select all on page")
                }
                rowOffset={pageStartIndex}
                pageSize={pageSize}
                virtualize={isShowAll || pagedInstruments.length > 120}
                virtualizeThreshold={virtualizeThreshold}
                headerFilterContext={tableHeaderFilterContext}
                onResetFilters={hasActiveFilters ? resetAllFilters : undefined}
                resetScrollKey={`${activeTab}|${statusFilter}|${expiryFilter}|${calTypeFilter}|${columnFiltersResetKey}|${sortMode}|${deferredSearchQuery}`}
                onToggleSelect={handleToggleSelect}
                onToggleSelectAllVisible={handleToggleSelectAllVisible}
                onView={openViewDrawer}
                onEdit={openEditDrawer}
                onDelete={handleDelete}
                onOpenReport={handleOpenReportModal}
                onOpenPhoto={handleOpenPhotoLightbox}
              />
            )}

            {/* Floating Batch Action Dock when one or more rows are selected */}
            <BatchActionBar
              selectedCount={selectedInstruments.length}
              totalFilteredCount={filteredInstruments.length}
              allVisibleSelected={allVisibleSelected}
              isAdmin={auth.isAdmin}
              exporting={batchExporting}
              deleting={batchDeleting}
              onSelectAllFiltered={handleSelectAllFiltered}
              onClearSelection={clearSelection}
              onBatchEdit={() => setBatchEditOpen(true)}
              onBatchExport={() => handleExportExcel("selected")}
              onBatchPrint={() => handlePrint(selectedInstruments)}
              onBatchDelete={handleBatchDelete}
            />

            <footer className="relative flex h-10 shrink-0 items-center border-t border-zinc-100 bg-white px-7 dark:border-white/[0.06] dark:bg-[#09090b]">
              <TablePagination
                currentPage={safePage}
                totalPages={totalPages}
                totalItems={totalFilteredCount}
                categoryTotal={categoryScoped.length}
                complianceControl={
                  <ComplianceIndicator
                    controlled={stats.controlled}
                    compliancePct={stats.compliancePct}
                    valid={stats.valid}
                    expired={stats.expired}
                    tierSegments={stats.tierSegments}
                    onFilterStatus={handleSelectStatusFilter}
                    onFilterExpiry={handleSelectExpiryFilter}
                  />
                }
                pageSize={pageSize}
                onPageChange={setCurrentPage}
                onPageSizeChange={handlePageSizeChange}
              />
            </footer>
          </div>

          {/* QI / QC Quality Workbench Shell (Keep-Alive Lazy Micro-Module Runtime) */}
          <WorkbenchShell
            visible={activeWorkspace === "workbench"}
            activeToolId={activeWorkbenchToolId}
            mountedToolIds={mountedWorkbenchTools}
            hostOverlayOpen={hostOverlayOpen}
            theme={theme}
            immersive={workbenchImmersive}
            cacheLimitMb={settings.workbenchCacheLimitMb || 1024}
            onCacheLimitChanged={handleWorkbenchCacheLimitChanged}
            onCacheCleared={handleWorkbenchCacheCleared}
            onToggleImmersive={handleToggleWorkbenchImmersive}
            onLaunchTool={launchWorkbenchTool}
            onBackToHub={openWorkbenchHub}
            onCloseTool={closeWorkbenchTool}
            onNotify={notify}
            incomingFiles={workbenchIncomingFiles}
            onConsumeIncomingFile={consumeWorkbenchIncomingFile}
          />
          </div>
        </motion.div>
      )}

      {/* Dedicated Landscape A4 Print View (Mounted strictly when printing) */}
      {printMounted && (
        <PrintLedgerView
          instruments={printOverrideItems ?? filteredInstruments}
          settings={settings}
          activeCategory={activeTab}
          logoDataUrl={logoDataUrl}
        />
      )}

      {/* Command Palette (Cmd/Ctrl + K) */}
      <CommandPalette
        open={commandOpen}
        instruments={instruments}
        warningThresholds={settings.warningThresholds}
        isAdmin={auth.isAdmin}
        themePreference={themePreference}
        onClose={() => setCommandOpen(false)}
        onSelectInstrument={(inst) => {
          setActiveWorkspace("ledger");
          setWorkbenchImmersive(false);
          openViewDrawer(inst);
        }}
        onNavigateTab={(tab) => {
          setActiveWorkspace("ledger");
          setWorkbenchImmersive(false);
          setActiveTab(tab);
          setColumnFilters((prev) => ({
            ...prev,
            names: [],
            departments: [],
            serialNos: [],
            modelSpecs: [],
            locations: [],
            cycles: [],
          }));
        }}
        onFilterStatus={(st) => {
          setActiveWorkspace("ledger");
          setWorkbenchImmersive(false);
          handleSelectStatusFilter(st);
        }}
        onFilterExpiry={(f) => {
          setActiveWorkspace("ledger");
          setWorkbenchImmersive(false);
          handleSelectExpiryFilter(f);
        }}
        onOpenAlerts={() => openAlertModal()}
        onCreateInstrument={openCreateDrawer}
        onOpenImport={() => setImportModalOpen(true)}
        onExportAll={() => handleExportExcel("all")}
        onPrint={() => handlePrint()}
        onLock={handleLock}
        onOpenSettings={openSettingsTab}
        syncConfigured={Boolean(syncConfig?.configured && syncConfig?.enabled)}
        onSyncNow={handleSyncNow}
        onSelectThemePreference={(pref) => handleSelectThemePreference(pref)}
        onLoginOrLogout={() => {
          if (auth.isAdmin) handleLogout();
          else setLoginModalOpen(true);
        }}
        onOpenWorkbenchHub={openWorkbenchHub}
        onLaunchWorkbenchTool={(toolId) => launchWorkbenchTool(toolId)}
      />

      {/* Expiry Alert Popup Modal (Alerts Info Only) */}
      <ExpiryAlertModal
        open={alertModalOpen && !(auth.isInitialized && auth.isLocked)}
        instruments={instruments}
        settings={settings}
        precomputedSummary={alertSummary}
        mutedToday={mutedToday}
        onToggleMuteToday={handleToggleMuteToday}
        onClose={() => setAlertModalOpen(false)}
        onSelectInstrument={(inst) => openViewDrawer(inst)}
        onApplyFilterInList={handleApplyFilterFromAlertModal}
      />

      {/* Modals & Drawers */}
      <InstrumentDrawer
        openDrawer={drawerOpen}
        mode={drawerMode}
        initialCategory={activeTab === "fixture" ? "fixture" : "gauge"}
        instrument={editingInstrument}
        allInstruments={instruments}
        warningThresholds={settings.warningThresholds}
        onClose={() => setDrawerOpen(false)}
        onSaved={() => refreshAll()}
        onNotify={notify}
      />

      <ImageLightbox
        photoPath={lightboxState?.photoPath ?? null}
        title={lightboxState?.title}
        subtitle={lightboxState?.subtitle}
        onClose={() => setLightboxState(null)}
      />

      <ReportModal
        instrument={reportInstrument}
        isAdmin={auth.isAdmin}
        onClose={() => setReportInstrument(null)}
        onChanged={() => refreshAll()}
        onNotify={notify}
        onOpenInPdfWorkbench={(file) => launchWorkbenchTool("pdf-balloon", file)}
      />

      <AdminLoginModal
        open={loginModalOpen}
        defaultUsername={auth.username}
        defaultKeepSession={settings.keepAdminSession}
        defaultSessionDays={settings.adminSessionDays}
        totpEnabled={auth.totpEnabled}
        authLockedUntil={auth.authLockedUntil}
        onClose={() => setLoginModalOpen(false)}
        onSuccess={(st, keepSession, sessionDays, reason) => {
          setAuth(st);
          setSettings((prev) => ({
            ...prev,
            keepAdminSession: keepSession,
            adminSessionDays: sessionDays,
          }));
          toast<AppToastData>({
            title:
              reason === "reset"
                ? "密码已重置并自动登录"
                : `欢迎回来，${st.username}`,
            description:
              reason === "reset"
                ? "新密码已生效，当前已切换至管理员编辑模式"
                : keepSession
                  ? `${sessionDays} 天内保持管理员登录状态`
                  : "仅本次会话有效，关闭软件后将自动退出",
            type: "success",
            data: {
              kind: "account",
              username: st.username,
              avatarUrl: avatarDataUrl || undefined,
              badge: reason === "reset" ? "已重置" : "管理员",
            },
          });
        }}
      />

      <SettingsModal
        openModal={settingsModalOpen}
        initialTab={settingsInitialTab}
        isAdmin={auth.isAdmin}
        adminSessionExpiresAt={auth.adminSessionExpiresAt}
        totpEnabled={auth.totpEnabled}
        recoveryCodesRemaining={auth.recoveryCodesRemaining}
        accountBg={accountBg}
        onAccountBgChange={handleAccountBgChange}
        themePreference={themePreference}
        autoUiZoom={autoUiZoom ?? 1.0}
        onSelectThemePreference={handleSelectThemePreference}
        onAppearanceChange={applyAppearancePatch}
        settings={settings}
        instrumentCount={instruments.length}
        availableUpdate={availableUpdate}
        updatingApp={updatingApp}
        updateProgress={updateProgress}
        remoteLock={remoteLock}
        onRemoteLockUpdated={setRemoteLock}
        onUpdateDetected={(res) => {
          startupUpdateCheckedRef.current = true;
          manualUpdateResultRef.current += 1;
          setAvailableUpdate(res.hasUpdate ? res : null);
        }}
        onTriggerInstallUpdate={handleInstallUpdate}
        syncConfig={syncConfig}
        syncStatus={syncStatus}
        syncing={syncing}
        syncProgress={syncProgress}
        onSyncConfigSaved={(next) => {
          setSyncConfig(next);
          if (!next.enabled || !next.configured) {
            setSyncStatus(null);
            setSyncBannerOpen(false);
          }
        }}
        onSyncStatusUpdated={(next) => {
          setSyncStatus(next);
        }}
        onSyncNow={handleSyncNow}
        onSyncManualPush={() => handleSyncPush(false)}
        onSyncManualPull={() => handleSyncPull(false)}
        onOpenSyncConflict={() => setSyncConflictOpen(true)}
        onClose={() => setSettingsModalOpen(false)}
        onSettingsChanged={(next) => {
          setSettings((prev) => ({ ...prev, ...next }));
          if (next.adminUsername !== undefined || next.appLockEnabled !== undefined || next.appLockPinLength !== undefined) {
            setAuth((prev) => ({
              ...prev,
              username: next.adminUsername || prev.username,
              appLockEnabled: next.appLockEnabled ?? prev.appLockEnabled,
              appLockPinLength: next.appLockPinLength ?? prev.appLockPinLength,
            }));
          }
        }}
        onDataRestored={() => {
          setMountedWorkbenchTools((prev) => prev.filter((id) => id !== "pdf-balloon"));
          setActiveWorkbenchToolId((cur) => (cur === "pdf-balloon" ? null : cur));
          setWorkbenchImmersive(false);
          refreshAll();
        }}
        onAppReset={handleAppReset}
        previewingOnboarding={onboardingPreviewOpen}
        onPreviewOnboarding={(style) => setOnboardingPreviewStyle(style)}
        onNotify={notify}
        onRequestLogin={() => setLoginModalOpen(true)}
        onOpenAppLockSetup={(mode) =>
          setAppLockSetupState({ open: true, mode, lockAfterSave: false })
        }
        onLockNow={handleLock}
        onDisableAppLock={handleDisableAppLock}
      />

      <AppLockSetupModal
        open={appLockSetupState.open}
        mode={appLockSetupState.mode}
        lockAfterSave={appLockSetupState.lockAfterSave}
        initialPinLength={settings.appLockPinLength || 4}
        initialAutoLockMinutes={settings.autoLockMinutes}
        initialLockOnHide={settings.lockOnHide}
        initialLockOnStartup={settings.lockOnStartup}
        onClose={() =>
          setAppLockSetupState((prev) => ({ ...prev, open: false }))
        }
        onConfigured={(st, lockedNow) => {
          setAuth(st);
          api.getSettings().then(setSettings).catch(() => {});
          if (appLockSetupState.mode === "change") {
            notify("应用锁 PIN 码已更新", "success");
          } else if (lockedNow) {
            notify("已开启独立应用锁并锁定当前画面", "success");
          } else {
            notify("独立应用锁已开启，可随时按 ⌘/Ctrl + L 快捷锁定", "success");
          }
        }}
      />

      {closePrompt}

      {/* Right-to-Left Startup S3 Sync Notification Banner */}
      <SyncBannerToast
        open={
          syncBannerOpen &&
          !settingsModalOpen &&
          !syncConflictOpen &&
          !onboardingPreviewOpen &&
          !(auth.isInitialized && auth.isLocked)
        }
        status={syncStatus}
        syncing={syncing}
        progress={syncProgress}
        onPullNow={() => handleSyncPull(false)}
        onOpenConflict={() => {
          setSyncBannerOpen(false);
          setSyncConflictOpen(true);
        }}
        onOpenSettings={() => {
          setSyncBannerOpen(false);
          openSettingsTab("sync");
        }}
        onDismiss={() => setSyncBannerOpen(false)}
      />

      {/* Explicit Sync Conflict Resolution Modal */}
      <SyncConflictModal
        open={syncConflictOpen}
        status={syncStatus}
        syncing={syncing}
        progress={syncProgress}
        onClose={() => setSyncConflictOpen(false)}
        onResolvePull={() => handleSyncPull(true)}
        onResolvePush={() => handleSyncPush(true)}
      />

      <ImportModal
        openModal={importModalOpen}
        existingCount={instruments.length}
        initialDropPath={droppedImportFile?.path ?? null}
        initialDropFile={droppedImportFile?.file ?? null}
        onClose={() => {
          setImportModalOpen(false);
          setDroppedImportFile(null);
        }}
        onImported={() => refreshAll()}
        onNotify={notify}
      />

      {/* Batch Edit Modal (Admin only) */}
      <BatchEditModal
        open={batchEditOpen && auth.isAdmin}
        selectedInstruments={selectedInstruments}
        allInstruments={instruments}
        onClose={() => setBatchEditOpen(false)}
        onUpdated={(affectedCount) => {
          clearSelection();
          refreshAll();
          notify(`已批量更新 ${affectedCount} 台设备记录`, "success");
        }}
        onNotify={notify}
      />

      {/* Full-Screen Adaptive Light & Dark App Lock Overlay */}
      <AppLockOverlay
        locked={auth.isInitialized && auth.isLocked}
        username={auth.username}
        pinLength={auth.appLockPinLength}
        focusNonce={windowFocusNonce}
        onUnlocked={(st, resetApplied) => {
          setAuth(st);
          refreshAll();
          if (resetApplied) {
            notify(
              st.appLockEnabled
                ? "已通过管理员验证解锁并更新应用锁 PIN 码"
                : "已通过管理员验证解锁并关闭应用锁",
              "success"
            );
          }
        }}
      />

      {/* Global In-App Confirm Dialog */}
      <ConfirmDialogHost />

      {/* One-Time Recovery Codes Modal (after first-launch onboarding TOTP binding sweep) */}
      <RecoveryCodesModal
        open={Boolean(onboardingRecoveryCodes && onboardingRecoveryCodes.length > 0)}
        username={auth.username || settings.adminUsername || "admin"}
        codes={onboardingRecoveryCodes ?? []}
        onClose={() => setOnboardingRecoveryCodes(null)}
      />

      {/* Bottom-Center Floating Theme Status Capsule (主题：跟随系统 / 亮色 / 暗色) */}
      <ThemeStatusCapsule
        visible={themeCapsuleVisible}
        preference={themePreference}
      />

      {/* Liquid Glass Stacked Toast Notifications (above Onboarding z-[120]) */}
      <GlassToaster
        side="bottom"
        align="end"
        offset={18}
        zIndex={220}
        title={isEn ? "Notifications" : "通知"}
        labels={{
          less: isEn ? "Show less" : "收起",
          clear: isEn ? "Clear" : "清空",
        }}
        aria-label={isEn ? "Notifications" : "系统通知"}
      >
        {(item) => <AppCustomToast item={item} />}
      </GlassToaster>
    </div>
    </MorphTooltipProvider>
    </I18nProvider>
  );
}
