import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FileUp,
  FileText,
  ArrowUpRight,
  CirclePlus,
  MousePointer2,
  Hand,
  Undo2,
  Redo2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
  ScanLine,
  ShieldCheck,
  CircleCheck,
  AlertTriangle,
  X,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
  Keyboard,
  RotateCw,
  Trash2,
  Maximize,
  Minimize,
  House,
  Search,
  HardDrive,
  CheckCircle2,
  Sparkles,
  ScanSearch,
  Link2,
  Ban,
  Target,
  Filter,
} from 'lucide-react';
import pdfPackage from 'pdfjs-dist/package.json';
import { isTauriEnvironment } from '@/lib/themeTransition';
import type { WorkbenchToolProps } from '../../types';
import { pickPdfFileInTauri, readLocalFileAsWebFile } from '../../desktopBridge';
import type {
  DimensionFeatureSymbol,
  DimensionSourceKind,
  DocumentView,
  KeySymbolKind,
  Marker,
  MarkerDimension,
  MarkerStyle,
  PdfSession,
  Rect,
  Tool,
} from './types';
import type { ImageOptions } from './core/export';
import { DEFAULT_STYLE } from './types';
import { clamp, DEFAULT_PAGE_SPACING, MAX_PAGE_SPACING } from './core/geometry';
import {
  computeNextNumber,
  deleteAndRenumberMarkers,
  renumberMarkersByReadingOrder,
  renumberMarkersSequential,
} from './core/renumber';
import {
  analyzePdfPageVector,
  bindMarkersToCandidatesExclusive,
  buildAutoBalloonMarkers,
  filterKeyDimensionCandidates,
  findNearestDimensionCandidate,
  type PageVectorAnalysis,
} from './core/vector-extract';
import {
  KEY_CHARACTERISTIC_SYMBOLS,
  SPECIAL_TOLERANCE_SYMBOLS,
  canonicalizeGdtSymbol,
  classifyKeySymbolPrefix,
  formatDimensionSummary,
  formatNumberCompact,
  lookupTolerance,
  matchesKeySymbolFilter,
  parseDimensionText,
  recalculateMarkerDimension,
  resolveActiveToleranceStandard,
} from './core/tolerance-rules';
import type { GdtSymbolChar } from './core/gdt-symbols';
import { GdtSymbolIcon } from './components/GdtSymbolIcon';
import {
  clearDrafts,
  draftContent,
  findDraft,
  getDraftCacheStats,
  readDraft,
  readWorkspace,
  saveMarkers,
  saveSource,
} from './core/drafts';
import type { StoredDraft } from './core/drafts';
import { formatFileSize } from '@/lib/status';
import type { WorkbenchCacheStats } from '@/types';
import { fingerprint } from './core/file-identity';
import { readTabWorkspace, rememberTabWorkspace } from './core/workspace-navigation';
import { RecentDocuments } from './components/RecentDocuments';
import { createId } from './core/id';
import { useHistory } from './hooks/useHistory';
import {
  isLinkActive,
  resizeStyle,
  scaleLinkedStyle,
  serializeLinkedFields,
  type LinkedStyleFields,
  type LinkedStyleKey,
} from './core/marker-size';
import { usePreferences } from './hooks/usePreferences';
import type { ExportPreferences } from './core/preferences';
import { Sidebar } from './components/Sidebar';
import { Inspector } from './components/Inspector';
import { Viewer } from './components/Viewer';
import type { SnapHighlightPreview, ViewerHandle } from './components/Viewer';
import { ExportDialog } from './components/ExportDialog';
import { ExcelExportDialog, type ExcelExportOptions } from './components/ExcelExportDialog';
import { OcrModelDialog } from './components/OcrModelDialog';
import { ToleranceSettingsPanel } from './components/ToleranceSettingsPanel';
import {
  listOcrModels,
  resolveReadyOcrModel,
  type OcrModelInfo,
} from './core/ocr-models';
import { Dialog, FolioDialogContext } from './components/Dialog';
import { ExportMenu } from './components/ExportMenu';
import { Filename } from './components/Filename';
import { NumberField } from './components/NumberField';
import { LoadingScreen } from './components/LoadingScreen';
import { Toast } from './components/Toast';
import type { Notification } from './components/Toast';
import './folio.css';

type AutoRecognizeMode =
  | 'auto-current'
  | 'auto-all'
  | 'bind-existing'
  | 'ocr-full-current'
  | 'key-current'
  | 'key-all'
  | 'key-ocr-current';

interface Job {
  label: string;
  progress: number;
  kind: 'open' | 'export' | 'ocr';
}

interface RevealState {
  visibleIds: Set<string>;
  poppingIds: Set<string>;
  current: number;
  total: number;
  summaryToast: string;
}

function rectsOverlapRatio(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }): number {
  const ix1 = Math.max(a.x, b.x);
  const iy1 = Math.max(a.y, b.y);
  const ix2 = Math.min(a.x + a.width, b.x + b.width);
  const iy2 = Math.min(a.y + a.height, b.y + b.height);
  const iw = Math.max(0, ix2 - ix1);
  const ih = Math.max(0, iy2 - iy1);
  const inter = iw * ih;
  if (inter <= 0) return 0;
  const minArea = Math.max(1, Math.min(a.width * a.height, b.width * b.height));
  return inter / minArea;
}

function findLastMatching<T>(items: T[], predicate: (item: T) => boolean): T | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    if (predicate(items[i])) return items[i];
  }
  return undefined;
}

export const FolioWorkbench = memo(function FolioWorkbench({
  active,
  hostOverlayOpen,
  theme,
  immersive,
  onToggleImmersive,
  incomingFile,
  onConsumeIncomingFile,
}: WorkbenchToolProps) {
  const [preferences, setPreferences] = usePreferences();
  const [session, setSession] = useState<PdfSession | null>(null),
    [selected, setSelected] = useState(new Set<string>());
  const history = useHistory(preferences.markerStyle),
    { items: markers, defaults, commit, commitSnapshot, replace, undo: rawUndo, redo: rawRedo } = history;
  const [nextNumber, setNextNumber] = useState(1),
    [linkedFields, setLinkedFields] = useState<LinkedStyleFields>(preferences.linkedFields);

  const undo = useCallback(() => {
    const prevSnapshot = history.current.current.past.at(-1);
    rawUndo();
    if (prevSnapshot) {
      setNextNumber(computeNextNumber(prevSnapshot.items));
    }
  }, [history.current, rawUndo]);

  const redo = useCallback(() => {
    const nextSnapshot = history.current.current.future[0];
    rawRedo();
    if (nextSnapshot) {
      setNextNumber(computeNextNumber(nextSnapshot.items));
    }
  }, [history.current, rawRedo]);
  const [inspectorPlacement, setInspectorPlacement] = useState(preferences.inspectorPlacement);
  const [sidebarTab, setSidebarTab] = useState(preferences.sidebarTab);
  const [zoomMode, setZoomMode] = useState(preferences.zoomMode);
  const [initialView, setInitialView] = useState<DocumentView>();

  // Annotation & region OCR are temporary; keep the underlying navigation tool across entry/exit.
  const [navigationTool, setNavigationTool] = useState<'select' | 'hand'>('select');
  const [temporaryTool, setTemporaryTool] = useState<'marker' | 'ocr-region' | null>(null);
  const [ocrTargetMarkerId, setOcrTargetMarkerId] = useState<string | null>(null);
  const tool: Tool = temporaryTool ?? navigationTool;
  const setTool = useCallback((next: Tool) => {
    if (next === 'select' || next === 'hand') {
      setNavigationTool(next);
      setTemporaryTool(null);
      setOcrTargetMarkerId(null);
    } else {
      setTemporaryTool(next);
      if (next !== 'ocr-region') setOcrTargetMarkerId(null);
    }
  }, []);
  const exitMarkerMode = useCallback(() => {
    setTemporaryTool(null);
    setOcrTargetMarkerId(null);
    setSelected(new Set());
  }, []);

  const [scale, setScale] = useState(preferences.zoomScale),
    [currentPage, setCurrentPage] = useState(1),
    [wheelZoom, setWheelZoom] = useState(preferences.wheelZoom),
    [wheelResize, setWheelResize] = useState(preferences.wheelResize),
    [resizeHovered, setResizeHovered] = useState(false),
    [sidebarOpen, setSidebarOpen] = useState(preferences.sidebarOpen);

  useEffect(() => {
    setPreferences((p) => {
      const nextLinked = isLinkActive(linkedFields);
      if (
        p.sidebarOpen === sidebarOpen &&
        p.sidebarTab === sidebarTab &&
        p.inspectorPlacement === inspectorPlacement &&
        p.wheelZoom === wheelZoom &&
        p.wheelResize === wheelResize &&
        p.linked === nextLinked &&
        p.linkedFields === linkedFields &&
        p.zoomMode === zoomMode &&
        p.zoomScale === scale &&
        p.markerStyle === defaults
      ) {
        return p;
      }
      return {
        ...p,
        sidebarOpen,
        sidebarTab,
        inspectorPlacement,
        wheelZoom,
        wheelResize,
        linked: nextLinked,
        linkedFields,
        zoomMode,
        zoomScale: scale,
        markerStyle: defaults,
      };
    });
  }, [
    sidebarOpen,
    sidebarTab,
    inspectorPlacement,
    wheelZoom,
    wheelResize,
    linkedFields,
    zoomMode,
    scale,
    defaults,
    setPreferences,
  ]);

  const changeExportPreferences = useCallback(
    (value: Partial<ExportPreferences>) =>
      setPreferences((p) => ({ ...p, imageExport: { ...p.imageExport, ...value } })),
    [setPreferences],
  );

  const [job, setJob] = useState<Job | null>(null),
    [notifications, setNotifications] = useState<Notification[]>([]);
  const notificationId = useRef(0);
  const [resourceErrors, setResourceErrors] = useState<string[]>([]),
    [settings, setSettings] = useState(false),
    [exportDialog, setExportDialog] = useState(false),
    [excelExportDialog, setExcelExportDialog] = useState(false);
  const [settingsPage, setSettingsPage] = useState<'general' | 'tolerance' | 'shortcuts' | 'resources'>('general');
  const [hoveredMarkerId, setHoveredMarkerId] = useState<string | null>(null);
  const [snapPreview, setSnapPreview] = useState<SnapHighlightPreview | null>(null);
  const [recognizeMenuOpen, setRecognizeMenuOpen] = useState(false);
  const [keyMenuOpen, setKeyMenuOpen] = useState(false);
  const [recognizing, setRecognizing] = useState(false);
  const [revealState, setRevealState] = useState<RevealState | null>(null);
  const revealTimerRef = useRef<number | null>(null);
  const revealSummaryRef = useRef<string>('');
  const [ocrModels, setOcrModels] = useState<OcrModelInfo[]>([]);
  const [ocrModelDialog, setOcrModelDialog] = useState<{
    mode: 'prompt' | 'manage';
    reason?: string;
  } | null>(null);
  const pendingOcrActionRef = useRef<
    | { kind: 'region'; markerId?: string }
    | { kind: 'auto'; mode: AutoRecognizeMode }
    | null
  >(null);
  const recognizeMenuRef = useRef<HTMLDivElement>(null);
  const keyMenuRef = useRef<HTMLDivElement>(null);
  const vectorCacheRef = useRef<Map<string, PageVectorAnalysis>>(new Map());
  const vectorInFlightRef = useRef<Map<string, Promise<PageVectorAnalysis>>>(new Map());
  const [recentPickerOpen, setRecentPickerOpen] = useState(false);
  const [confirmClearDrafts, setConfirmClearDrafts] = useState(false),
    [clearingDrafts, setClearingDrafts] = useState(false),
    [clearDraftError, setClearDraftError] = useState('');
  const [editing, setEditing] = useState<string | null>(null),
    [editValue, setEditValue] = useState(''),
    [editNominal, setEditNominal] = useState(''),
    [editTolPlus, setEditTolPlus] = useState(''),
    [editTolMinus, setEditTolMinus] = useState(''),
    [editSourceKind, setEditSourceKind] = useState<DimensionSourceKind>('manual'),
    [editRawText, setEditRawText] = useState(''),
    [editPrefixTag, setEditPrefixTag] = useState(''),
    [editGdtSymbol, setEditGdtSymbol] = useState<GdtSymbolChar>('⏥'),
    [editGdtDiameterZone, setEditGdtDiameterZone] = useState(false),
    [editGdtDatum, setEditGdtDatum] = useState(''),
    [editFeatureSymbol, setEditFeatureSymbol] = useState<DimensionFeatureSymbol | ''>('');

  const activeStandard = useMemo(
    () =>
      resolveActiveToleranceStandard(
        preferences.toleranceStandards,
        preferences.activeToleranceStandardId,
      ),
    [preferences.toleranceStandards, preferences.activeToleranceStandardId],
  );
  const [password, setPassword] = useState<{
      incorrect: boolean;
      resolve: (value: string | null) => void;
    } | null>(null),
    [passwordValue, setPasswordValue] = useState('');
  const [lastDraftId, setLastDraftId] = useState<string>(),
    [libraryRevision, setLibraryRevision] = useState(0),
    [cacheStats, setCacheStats] = useState<WorkbenchCacheStats | null>(null),
    [saveState, setSaveState] = useState<'saved' | 'saving' | 'unavailable'>('saved'),
    [draggingFile, setDraggingFile] = useState(false);
  const [initializing, setInitializing] = useState(true),
    [closingDocument, setClosingDocument] = useState(false);

  const rootRef = useRef<HTMLDivElement>(null),
    navShellRef = useRef<HTMLDivElement>(null),
    input = useRef<HTMLInputElement>(null),
    viewer = useRef<ViewerHandle>(null),
    controller = useRef<AbortController | null>(null),
    exportController = useRef<AbortController | null>(null),
    dragDepth = useRef(0);

  const draftWrites = useRef<Promise<unknown>>(Promise.resolve()),
    sourceReady = useRef<string | null>(null),
    sourceFailed = useRef(false),
    sessionTarget = useRef<string | null>(null),
    alive = useRef(true);

  const sessionRef = useRef(session);
  sessionRef.current = session;

  const sidebarOpenRef = useRef(sidebarOpen);
  sidebarOpenRef.current = sidebarOpen;

  const displayMarkers = useMemo(
    () => (revealState ? markers.filter((m) => revealState.visibleIds.has(m.id)) : markers),
    [markers, revealState],
  );

  const selectedMarkers = useMemo(
    () => markers.filter((a) => selected.has(a.id)),
    [markers, selected],
  );
  const activeStyle = selectedMarkers.at(-1) ?? defaults;
  const [pendingPaint, setPendingPaint] = useState<string | null>(null);
  const loadingDocument = initializing || job?.kind === 'open' || pendingPaint !== null;
  const busy = initializing || closingDocument || !!job || pendingPaint !== null;

  // React 18 compatible `inert` sync for collapsed sidebar shell
  useEffect(() => {
    const el = navShellRef.current as (HTMLDivElement & { inert?: boolean }) | null;
    if (el) el.inert = !sidebarOpen;
  }, [sidebarOpen, session]);

  const firstPaint = useCallback(
    (id: string) => setPendingPaint((current) => (current === id ? null : current)),
    [],
  );

  const notify = useCallback((text: string, error = false) => {
    const notification = { id: ++notificationId.current, text, error };
    setNotifications((current) =>
      [...current.filter((item) => item.text !== text), notification].slice(-3),
    );
  }, []);

  const stopRevealAnimation = useCallback(
    (showSummaryToast = false) => {
      if (revealTimerRef.current !== null) {
        window.clearTimeout(revealTimerRef.current);
        revealTimerRef.current = null;
      }
      const summary = revealSummaryRef.current;
      revealSummaryRef.current = '';
      setRevealState(null);
      if (showSummaryToast && summary) {
        notify(summary);
      }
    },
    [notify],
  );

  const focusMarkerCentered = useCallback(
    (marker: Marker, delayMs = 0, durationMs?: number) => {
      const target = marker.dimension?.bbox;
      const fx = target ? (marker.x + target.x + target.width / 2) / 2 : marker.x;
      const fy = target ? (marker.y + target.y + target.height / 2) / 2 : marker.y;
      const run = () => {
        if (!alive.current) return;
        viewer.current?.focusPoint(marker.page, fx, fy, {
          center: true,
          animate: true,
          durationMs,
        });
      };
      if (delayMs > 0) {
        window.setTimeout(run, delayMs);
      } else {
        run();
      }
    },
    [],
  );

  const startRevealAnimation = useCallback(
    (
      keptIds: string[],
      orderedNewMarkers: Marker[],
      summaryToast: string,
      options: { speedMs: number; followCamera: boolean; sidebarWasClosed: boolean },
    ) => {
      stopRevealAnimation(false);
      if (!orderedNewMarkers.length) {
        if (summaryToast) notify(summaryToast);
        return;
      }

      const speed = clamp(options.speedMs, 20, 400);
      const baseVisible = new Set<string>(keptIds);
      const recentPopQueue: string[] = [];
      revealSummaryRef.current = summaryToast;
      setRevealState({
        visibleIds: new Set(baseVisible),
        poppingIds: new Set(),
        current: 0,
        total: orderedNewMarkers.length,
        summaryToast,
      });

      let idx = 0;
      let lastPage = -1;

      const step = () => {
        if (!alive.current) return;
        const m = orderedNewMarkers[idx];
        baseVisible.add(m.id);
        recentPopQueue.push(m.id);
        if (recentPopQueue.length > 4) recentPopQueue.shift();

        const isFirst = idx === 0;
        const isLast = idx === orderedNewMarkers.length - 1;
        const pageChanged = lastPage !== -1 && m.page !== lastPage;
        lastPage = m.page;

        setRevealState({
          visibleIds: new Set(baseVisible),
          poppingIds: new Set(recentPopQueue),
          current: idx + 1,
          total: orderedNewMarkers.length,
          summaryToast,
        });

        if (options.followCamera) {
          const target = m.dimension?.bbox;
          const fx = target ? (m.x + target.x + target.width / 2) / 2 : m.x;
          const fy = target ? (m.y + target.y + target.height / 2) / 2 : m.y;
          const panDuration = clamp(Math.round(speed * 2.4), 140, 320);
          viewer.current?.focusPoint(m.page, fx, fy, {
            center: true,
            animate: true,
            durationMs: panDuration,
            onlyIfOutsideMargin: isFirst || isLast || pageChanged ? undefined : 0.22,
          });
        }

        idx++;
        if (idx < orderedNewMarkers.length) {
          const extraPageDelay = pageChanged ? 140 : 0;
          revealTimerRef.current = window.setTimeout(step, speed + extraPageDelay);
        } else {
          revealTimerRef.current = window.setTimeout(() => {
            if (!alive.current) return;
            revealTimerRef.current = null;
            const msg = revealSummaryRef.current;
            revealSummaryRef.current = '';
            setRevealState(null);
            if (msg) notify(msg);
          }, 260);
        }
      };

      const initialDelay = options.sidebarWasClosed ? 220 : 30;
      revealTimerRef.current = window.setTimeout(step, initialDelay);
    },
    [notify, stopRevealAnimation],
  );

  useEffect(() => {
    stopRevealAnimation(false);
  }, [session?.id, stopRevealAnimation]);

  useEffect(() => {
    return () => {
      if (revealTimerRef.current !== null) {
        window.clearTimeout(revealTimerRef.current);
        revealTimerRef.current = null;
      }
    };
  }, []);

  const dismissNotification = useCallback((id: number) => {
    setNotifications((current) => current.filter((item) => item.id !== id));
  }, []);

  const reportSaveFailure = useCallback(
    (error: unknown) => {
      if (!alive.current) return;
      setSaveState('unavailable');
      notify(
        error instanceof DOMException && error.name === 'QuotaExceededError'
          ? '本机存储空间不足，请先导出当前 PDF，并在首页删除不需要的草稿。'
          : `草稿保存失败：${error instanceof Error ? error.message : String(error)}。请先导出 PDF。`,
        true,
      );
    },
    [notify],
  );

  useEffect(() => {
    const existing = new Set(markers.map((a) => a.id));
    setSelected((previous) => {
      const remaining = new Set([...previous].filter((id) => existing.has(id)));
      return remaining.size === previous.size ? previous : remaining;
    });
  }, [markers]);

  useEffect(() => {
    alive.current = true;
    void readWorkspace()
      .then(async (persisted) => {
        if (!alive.current) return;
        const value = readTabWorkspace() ?? persisted;
        setLastDraftId(value.activeId);
        if (value.activeId && value.screen === 'document') {
          const saved = await readDraft(value.activeId);
          if (saved && alive.current) await restoreDraft(saved);
          else rememberTabWorkspace({ screen: 'home' });
        }
      })
      .catch((error) => {
        if (!alive.current) return;
        setSaveState('unavailable');
        notify(
          `无法读取本机草稿：${error instanceof Error ? error.message : String(error)}`,
          true,
        );
      })
      .finally(() => {
        if (alive.current) setInitializing(false);
      });
    return () => {
      alive.current = false;
      controller.current?.abort();
      exportController.current?.abort();
    };
  }, []);

  useEffect(
    () => () => {
      if (session) setTimeout(() => void session.doc.loadingTask.destroy().catch(() => {}), 0);
    },
    [session],
  );

  const viewState = useRef<{ id: string; view: DocumentView } | null>(null);
  const nextNumberRef = useRef(nextNumber);
  nextNumberRef.current = nextNumber;
  const draftTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const draftRequest = useRef(0);

  const scheduleDraft = useCallback(() => {
    clearTimeout(draftTimer.current);
    const current = sessionRef.current;
    if (!current || sourceReady.current !== current.id) return;
    const request = ++draftRequest.current;
    setSaveState('saving');
    draftTimer.current = setTimeout(() => {
      const s = sessionRef.current;
      if (!s || sourceReady.current !== s.id) return;
      const view = viewState.current?.id === s.id ? viewState.current.view : undefined;
      const items = history.current.current.items,
        next = nextNumberRef.current;
      draftWrites.current = draftWrites.current
        .catch(() => {})
        .then(() => saveMarkers(s, items, view, next))
        .then(() => {
          if (
            alive.current &&
            sessionRef.current?.id === s.id &&
            !sourceFailed.current &&
            request === draftRequest.current
          )
            setSaveState('saved');
        })
        .catch(reportSaveFailure);
    }, 500);
  }, [history.current, reportSaveFailure]);

  const changeView = useCallback(
    (id: string, view: DocumentView) => {
      if (sessionRef.current?.id !== id) return;
      viewState.current = { id, view };
      scheduleDraft();
    },
    [scheduleDraft],
  );

  useEffect(() => {
    scheduleDraft();
    return () => clearTimeout(draftTimer.current);
  }, [session, markers, nextNumber, scheduleDraft]);

  // Flush small marker metadata immediately when switching away from this tool or hiding window
  // (guarantees zero data loss before Keep-Alive idle auto-hibernation).
  const flushMetadataNow = useCallback(() => {
    const s = sessionRef.current;
    if (s && sourceReady.current === s.id) {
      clearTimeout(draftTimer.current);
      const items = history.current.current.items,
        view = viewState.current?.id === s.id ? viewState.current.view : undefined,
        next = nextNumberRef.current;
      draftWrites.current = draftWrites.current
        .catch(() => {})
        .then(() => saveMarkers(s, items, view, next))
        .catch(reportSaveFailure);
    }
  }, [history.current, reportSaveFailure]);

  const wasActiveRef = useRef(active);
  useEffect(() => {
    if (wasActiveRef.current && !active) {
      flushMetadataNow();
    }
    wasActiveRef.current = active;
  }, [active, flushMetadataNow]);

  useEffect(() => {
    document.addEventListener('visibilitychange', flushMetadataNow);
    window.addEventListener('pagehide', flushMetadataNow);
    return () => {
      document.removeEventListener('visibilitychange', flushMetadataNow);
      window.removeEventListener('pagehide', flushMetadataNow);
    };
  }, [flushMetadataNow]);

  // Refresh cache usage stats and OCR model status when opening Folio Settings
  useEffect(() => {
    if (!settings) return;
    let cancelled = false;
    void getDraftCacheStats()
      .then((stats) => {
        if (!cancelled) setCacheStats(stats);
      })
      .catch(() => {});
    void listOcrModels()
      .then((models) => {
        if (!cancelled) setOcrModels(models);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [settings, libraryRevision]);

  // Pre-fetch local OCR model catalog status once on mount
  useEffect(() => {
    let cancelled = false;
    void listOcrModels()
      .then((models) => {
        if (!cancelled) setOcrModels(models);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  async function openFile(
    file: File,
    retained?: Marker[],
    compatibility = false,
    suppliedPassword?: string,
    reloadReason?: 'compatibility' | 'resources',
    restored?: { view?: DocumentView; nextNumber?: number },
    stored?: StoredDraft,
  ) {
    if (exportController.current) return;
    if (!/\.pdf$/i.test(file.name)) {
      notify('请选择 PDF 文件', true);
      return;
    }
    controller.current?.abort();
    setPendingPaint(null);
    setNotifications([]);
    const next = new AbortController();
    controller.current = next;
    setJob({ label: '正在读取 PDF…', progress: 0, kind: 'open' });
    try {
      await flushCurrentDraft();
      next.signal.throwIfAborted();
      let sourceBytes = stored?.source.bytes;
      let draftId = stored?.source.id ?? (reloadReason ? sessionRef.current?.draftId : undefined);
      if (!stored && !reloadReason) {
        sourceBytes = new Uint8Array(await file.arrayBuffer());
        draftId = await fingerprint(sourceBytes, next.signal);
        try {
          stored = (await findDraft(draftId)) ?? undefined;
        } catch (error) {
          if (!(error instanceof DOMException && /Security|InvalidState/.test(error.name)))
            throw error;
        }
        next.signal.throwIfAborted();
        if (stored) {
          draftId = stored.source.id;
          sourceBytes = stored.source.bytes;
          retained = stored.draft.markers;
          compatibility = stored.draft.compatibility ?? false;
          restored = stored.draft;
          file = new File([], `${stored.source.name}.pdf`, { type: 'application/pdf' });
        }
      }
      const revision =
        stored?.draft.revision ?? (reloadReason ? sessionRef.current?.draftRevision : 0);
      const { openPdf } = await import('./core/pdf');
      next.signal.throwIfAborted();
      const loaded = await openPdf(file, {
        signal: next.signal,
        bytes: sourceBytes,
        compatibility,
        password: suppliedPassword,
        refreshResources: reloadReason === 'resources',
        onProgress: (value) => {
          if (!next.signal.aborted)
            setJob({ label: '正在准备文档页面…', progress: value, kind: 'open' });
        },
        onResourceError: (message) => {
          if (controller.current === next && !next.signal.aborted)
            setResourceErrors((list) => [...new Set([...list, message])]);
        },
        requestPassword: (incorrect) =>
          new Promise((resolve) => {
            if (next.signal.aborted) {
              resolve(null);
              return;
            }
            setPasswordValue('');
            setPassword({ incorrect, resolve });
            next.signal.addEventListener(
              'abort',
              () => {
                resolve(null);
                setPassword(null);
              },
              { once: true },
            );
          }),
      });
      if (next.signal.aborted) {
        await loaded.doc.loadingTask.destroy();
        return;
      }
      const restoredMarkers = retained ?? loaded.importedMarkers ?? [];
      const savedNextNumber = restored?.nextNumber ?? loaded.importedNextNumber;
      loaded.draftId = draftId;
      loaded.draftRevision = revision;
      loaded.draftBaseline = stored
        ? draftContent(stored.draft.markers, stored.draft.nextNumber)
        : reloadReason
          ? sessionRef.current?.draftBaseline
          : undefined;
      setResourceErrors([...loaded.resourceErrors]);
      replace(restoredMarkers);
      setSelected(new Set());
      setCurrentPage(1);
      setTool('select');
      const initialNextNumber = reloadReason
        ? nextNumberRef.current
        : typeof savedNextNumber === 'number' && Number.isSafeInteger(savedNextNumber)
          ? clamp(savedNextNumber, 0, 999999)
          : restoredMarkers.length
            ? Math.max(...restoredMarkers.map((a) => a.number)) + 1
            : 1;
      setNextNumber(initialNextNumber);
      const restoreView = restored?.view ?? (reloadReason ? viewState.current?.view : undefined);
      setInitialView(restoreView);
      viewState.current = null;
      if (restoreView) {
        setZoomMode(restoreView.zoomMode);
        setScale(clamp(restoreView.scale, 0.1, 32));
      } else if (!stored && !reloadReason) {
        setZoomMode('fit');
      }
      sourceReady.current = null;
      sourceFailed.current = false;
      sessionTarget.current = loaded.id;
      setSaveState('saving');
      draftWrites.current = draftWrites.current
        .catch(() => {})
        .then(() =>
          saveSource(loaded, restoredMarkers, {
            view: restoreView,
            nextNumber: initialNextNumber,
            existing: !!stored || !!reloadReason,
          }),
        )
        .then((outcome) => {
          if (!alive.current || sessionTarget.current !== loaded.id) return;
          sourceReady.current = loaded.id;
          sourceFailed.current = false;
          setLastDraftId(loaded.draftId);
          rememberTabWorkspace({ screen: 'document', activeId: loaded.draftId });
          setSaveState('saved');
          if (outcome && outcome.evictedCount > 0) {
            notify(
              `本地缓存超出上限，已按 LRU 自动清理 ${outcome.evictedCount} 份较早草稿（释放 ${formatFileSize(outcome.freedBytes)}）`,
            );
          }
          scheduleDraft();
        })
        .catch((error) => {
          if (!alive.current || sessionTarget.current !== loaded.id) return;
          sourceReady.current = null;
          sourceFailed.current = true;
          reportSaveFailure(error);
        });
      setPendingPaint(loaded.id);
      setSession(loaded);
      notify(
        reloadReason === 'resources'
          ? '已重新加载图纸，标注已保留'
          : compatibility
            ? '已切换为兼容渲染，标注已保留'
            : loaded.importedMarkers
              ? `已打开 ${loaded.pages.length} 页文档，恢复 ${restoredMarkers.length} 个可编辑序号`
              : `已打开 ${loaded.pages.length} 页文档`,
      );
      return loaded;
    } catch (e) {
      if (!next.signal.aborted)
        notify(`打开失败：${e instanceof Error ? e.message : String(e)}`, true);
    } finally {
      if (controller.current === next) {
        setJob(null);
        setPassword(null);
      }
    }
  }

  function restoreDraft(value: StoredDraft) {
    return openFile(
      new File([], `${value.source.name}.pdf`, { type: 'application/pdf' }),
      value.draft.markers,
      value.draft.compatibility ?? false,
      undefined,
      undefined,
      value.draft,
      value,
    );
  }

  async function openSavedDraft(id: string) {
    if (busy) return;
    controller.current?.abort();
    const reading = new AbortController();
    controller.current = reading;
    setJob({ label: '正在读取本机草稿…', progress: 0, kind: 'open' });
    try {
      const saved = await readDraft(id);
      if (reading.signal.aborted) return;
      if (!saved) throw new Error('这份草稿已被删除');
      await restoreDraft(saved);
    } catch (error) {
      if (reading.signal.aborted) return;
      notify(`无法恢复草稿：${error instanceof Error ? error.message : String(error)}`, true);
      setLibraryRevision((value) => value + 1);
    } finally {
      if (controller.current === reading) setJob(null);
    }
  }

  function requestOpenFile(file: File) {
    if (initializing || closingDocument || exportController.current) return;
    void openFile(file);
  }

  const triggerPickPdf = useCallback(async () => {
    if (initializing || closingDocument || exportController.current) return;
    if (isTauriEnvironment()) {
      try {
        const picked = await pickPdfFileInTauri();
        if (picked) {
          void openFile(picked);
        }
      } catch (err) {
        notify(`读取文件失败：${err instanceof Error ? err.message : String(err)}`, true);
      }
      return;
    }
    input.current?.click();
  }, [initializing, closingDocument, notify]);

  // Consume incoming PDF routed from another module (e.g. Calibration Report preview)
  const openFileRef = useRef(openFile);
  openFileRef.current = openFile;
  const lastConsumedIncomingIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!incomingFile || initializing) return;
    if (lastConsumedIncomingIdRef.current === incomingFile.id) return;
    lastConsumedIncomingIdRef.current = incomingFile.id;
    onConsumeIncomingFile?.(incomingFile.id);
    void openFileRef.current(incomingFile.file);
  }, [incomingFile, initializing, onConsumeIncomingFile]);

  // Native Tauri v2 OS file drag-and-drop bridge
  const busyRef = useRef(busy);
  busyRef.current = busy;
  useEffect(() => {
    if (!active || hostOverlayOpen || !isTauriEnvironment()) {
      setDraggingFile(false);
      return;
    }
    let unlisten: (() => void) | undefined;
    let cancelled = false;

    const hitInside = (pos: { x: number; y: number }): boolean => {
      const el = rootRef.current;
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
        pos.x >= rect.left && pos.x <= rect.right && pos.y >= rect.top && pos.y <= rect.bottom
      );
    };

    import('@tauri-apps/api/webview')
      .then(({ getCurrentWebview }) =>
        getCurrentWebview().onDragDropEvent((event) => {
          if (cancelled) return;
          const payload = event.payload;
          if (payload.type === 'enter' || payload.type === 'over') {
            setDraggingFile(hitInside(payload.position));
          } else if (payload.type === 'leave') {
            setDraggingFile(false);
          } else if (payload.type === 'drop') {
            const inside = hitInside(payload.position);
            setDraggingFile(false);
            if (!inside || payload.paths.length === 0) return;
            if (busyRef.current || document.querySelector('.folio-workbench [role="dialog"]')) {
              return;
            }
            const targetPath =
              payload.paths.find((p) => /\.pdf$/i.test(p)) ?? payload.paths[0];
            if (!/\.pdf$/i.test(targetPath)) {
              notify('请选择 PDF 文件', true);
              return;
            }
            void readLocalFileAsWebFile(targetPath, 'application/pdf')
              .then((file) => openFileRef.current(file))
              .catch((err) => {
                notify(`读取拖入文件失败：${err instanceof Error ? err.message : String(err)}`, true);
              });
          }
        }),
      )
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [active, hostOverlayOpen, notify]);

  async function flushCurrentDraft(screen?: 'home') {
    const current = sessionRef.current;
    if (!current) return;
    clearTimeout(draftTimer.current);
    await draftWrites.current.catch(() => {});
    if (sourceReady.current !== current.id)
      throw new Error('当前文档尚未成功保存，请先导出 PDF，再重试');
    clearTimeout(draftTimer.current);
    const items = history.current.current.items,
      view = viewState.current?.id === current.id ? viewState.current.view : undefined,
      next = nextNumberRef.current;
    draftWrites.current = draftWrites.current
      .catch(() => {})
      .then(() => saveMarkers(current, items, view, next, screen));
    await draftWrites.current;
  }

  async function returnHome() {
    const current = sessionRef.current;
    if (!current || busy) return;
    setClosingDocument(true);
    try {
      await flushCurrentDraft('home');
      sourceReady.current = null;
      clearTimeout(draftTimer.current);
      setLastDraftId(current.draftId);
      rememberTabWorkspace({ screen: 'home', activeId: current.draftId });
      sessionRef.current = null;
      sessionTarget.current = null;
      viewState.current = null;
      setSession(null);
      replace([]);
      setSelected(new Set());
      setCurrentPage(1);
      setNextNumber(1);
      setInitialView(undefined);
      setTool('select');
      setResourceErrors([]);
      setSaveState('saved');
      setLibraryRevision((value) => value + 1);
      notify('已返回首页，所有文档的本机草稿已保留');
    } catch (error) {
      setSaveState('unavailable');
      notify(
        `暂时无法保留草稿，请先导出 PDF：${error instanceof Error ? error.message : String(error)}`,
        true,
      );
    } finally {
      setClosingDocument(false);
    }
  }

  const ensurePageVectorAnalysis = useCallback(
    async (
      targetSession: PdfSession,
      pageNumber: number,
      standard = activeStandard,
      gdtBlank = preferences.gdtBlankMode,
    ): Promise<PageVectorAnalysis> => {
      const cacheKey = `${targetSession.id}:${pageNumber}:${standard.id}:${gdtBlank ? '1' : '0'}`;
      const cached = vectorCacheRef.current.get(cacheKey);
      if (cached) return cached;
      const pending = vectorInFlightRef.current.get(cacheKey);
      if (pending) return pending;
      const promise = (async () => {
        const page = await targetSession.doc.getPage(pageNumber);
        const analysis = await analyzePdfPageVector(page, pageNumber, standard, { gdtBlank });
        vectorCacheRef.current.set(cacheKey, analysis);
        return analysis;
      })();
      vectorInFlightRef.current.set(cacheKey, promise);
      try {
        return await promise;
      } finally {
        vectorInFlightRef.current.delete(cacheKey);
      }
    },
    [activeStandard, preferences.gdtBlankMode],
  );

  // Clear vector analysis cache when switching document or changing tolerance ranges
  useEffect(() => {
    vectorCacheRef.current.clear();
    vectorInFlightRef.current.clear();
    setSnapPreview(null);
  }, [session?.id, preferences.toleranceStandards, preferences.gdtBlankMode]);

  // Silently pre-warm vector analysis for the current page so semi-auto clicking is instant
  useEffect(() => {
    if (!session) return;
    void ensurePageVectorAnalysis(session, currentPage).catch(() => {});
  }, [session, currentPage, ensurePageVectorAnalysis]);

  // Close recognize / key-dimension popovers on outside click / Escape
  useEffect(() => {
    if (!recognizeMenuOpen && !keyMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (recognizeMenuOpen && !recognizeMenuRef.current?.contains(target)) {
        setRecognizeMenuOpen(false);
      }
      if (keyMenuOpen && !keyMenuRef.current?.contains(target)) {
        setKeyMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setRecognizeMenuOpen(false);
        setKeyMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [recognizeMenuOpen, keyMenuOpen]);

  const toggleKeySymbolFilter = useCallback(
    (kind: KeySymbolKind) => {
      const next = {
        ...preferences.keySymbolFilter,
        [kind]: !preferences.keySymbolFilter[kind],
      };
      if (!next.bracket && !next.sc && !next.cc) {
        notify('请至少保留一种重点尺寸符号（【3】、▽、▼）', true);
        return;
      }
      setPreferences((p) => ({ ...p, keySymbolFilter: next }));
    },
    [notify, preferences.keySymbolFilter, setPreferences],
  );

  const filterExistingMarkersToKey = useCallback(() => {
    setKeyMenuOpen(false);
    const currentItems = history.current.current.items;
    if (!currentItems.length) return;
    const kept = currentItems.filter((m) =>
      matchesKeySymbolFilter(m.dimension, preferences.keySymbolFilter),
    );
    if (!kept.length) {
      notify('当前已有标注中未找到匹配的重点尺寸（【3】/▽/▼）', true);
      return;
    }
    if (kept.length === currentItems.length) {
      notify(`当前全部 ${kept.length} 处标注均已是重点尺寸`);
      return;
    }
    const res = renumberMarkersSequential(kept, 1);
    commit(() => res.items);
    setNextNumber(res.nextNumber);
    setSelected(new Set());
    notify(
      `已筛选保留 ${res.items.length} 处重点尺寸（移除 ${currentItems.length - res.items.length} 处普通尺寸并重排序号，可撤销恢复）`,
    );
  }, [commit, history.current, notify, preferences.keySymbolFilter]);

  // Clear snap preview when leaving marker mode
  useEffect(() => {
    if (tool !== 'marker') setSnapPreview(null);
  }, [tool]);

  const handleMarkerPointerMove = useCallback(
    (pos: { page: number; x: number; y: number } | null) => {
      const current = sessionRef.current;
      if (!pos || !current || tool !== 'marker') {
        setSnapPreview((prev) => (prev ? null : prev));
        return;
      }
      const cacheKey = `${current.id}:${pos.page}:${activeStandard.id}:${preferences.gdtBlankMode ? '1' : '0'}`;
      const analysis = vectorCacheRef.current.get(cacheKey);
      if (!analysis || !analysis.allCandidates.length) {
        setSnapPreview((prev) => (prev ? null : prev));
        return;
      }
      const claimed = history.current.current.items
        .filter((m) => m.page === pos.page && m.dimension?.bbox)
        .map((m) => m.dimension!.bbox!);
      const nearest = findNearestDimensionCandidate(
        analysis.allCandidates,
        pos.x,
        pos.y,
        40,
        claimed,
      );
      if (!nearest) {
        setSnapPreview((prev) => (prev ? null : prev));
        return;
      }
      const label = formatDimensionSummary(nearest.dimension);
      setSnapPreview((prev) =>
        prev &&
        prev.page === pos.page &&
        prev.rect.x === nearest.highlightBbox.x &&
        prev.rect.y === nearest.highlightBbox.y &&
        prev.label === label
          ? prev
          : { page: pos.page, rect: nearest.highlightBbox, label },
      );
    },
    [tool, activeStandard.id, preferences.gdtBlankMode, history.current],
  );

  const addMarker = useCallback(
    (page: number, x: number, y: number) => {
      const id = createId();
      const current = sessionRef.current;
      let boundDimension: MarkerDimension | undefined;
      let needsAsyncBind = false;
      const claimed = history.current.current.items
        .filter((m) => m.page === page && m.dimension?.bbox)
        .map((m) => m.dimension!.bbox!);
      if (current) {
        const cacheKey = `${current.id}:${page}:${activeStandard.id}:${preferences.gdtBlankMode ? '1' : '0'}`;
        const analysis = vectorCacheRef.current.get(cacheKey);
        if (analysis) {
          const nearest = findNearestDimensionCandidate(
            analysis.allCandidates,
            x,
            y,
            42,
            claimed,
          );
          if (nearest) boundDimension = { ...nearest.dimension };
        } else {
          needsAsyncBind = true;
        }
      }
      commit((items) => [
        ...items,
        {
          ...defaults,
          id,
          page,
          x,
          y,
          number: nextNumber,
          ...(boundDimension ? { dimension: boundDimension } : {}),
        },
      ]);
      setSelected(new Set([id]));
      setNextNumber((n) => n + 1);
      if (preferences.viewMode === 'original') {
        setPreferences((p) => ({ ...p, viewMode: 'balloon' }));
      }

      if (needsAsyncBind && current) {
        void ensurePageVectorAnalysis(current, page)
          .then((analysis) => {
            if (!alive.current || sessionRef.current?.id !== current.id) return;
            const liveClaimed = history.current.current.items
              .filter((m) => m.page === page && m.id !== id && m.dimension?.bbox)
              .map((m) => m.dimension!.bbox!);
            const nearest = findNearestDimensionCandidate(
              analysis.allCandidates,
              x,
              y,
              42,
              liveClaimed,
            );
            if (!nearest) return;
            commit((items) =>
              items.map((m) =>
                m.id === id && !m.dimension ? { ...m, dimension: { ...nearest.dimension } } : m,
              ),
            );
          })
          .catch(() => {});
      }
    },
    [
      commit,
      defaults,
      nextNumber,
      activeStandard.id,
      preferences.gdtBlankMode,
      preferences.viewMode,
      ensurePageVectorAnalysis,
      history.current,
      setPreferences,
    ],
  );

  const deleteMarkers = useCallback(
    (ids: Set<string>) => {
      if (!ids.size) return;
      const autoRenumber = preferences.autoRenumberOnDelete;
      let computedNext = nextNumberRef.current;
      commit((items) => {
        const res = deleteAndRenumberMarkers(items, ids, autoRenumber);
        computedNext = res.nextNumber;
        return res.items;
      });
      setNextNumber(computedNext);
      setSelected(new Set());
      setHoveredMarkerId((prev) => (prev && ids.has(prev) ? null : prev));
      notify(
        autoRenumber
          ? `已删除 ${ids.size} 个标注并顺延重排序号，可撤销恢复`
          : `已删除 ${ids.size} 个标注，可撤销恢复`,
      );
    },
    [commit, notify, preferences.autoRenumberOnDelete],
  );

  const renumberAllMarkers = useCallback(() => {
    const currentItems = history.current.current.items;
    if (!currentItems.length) return;
    let computedNext = 1;
    commit((items) => {
      const res = renumberMarkersByReadingOrder(items, 1);
      computedNext = res.nextNumber;
      return res.items;
    });
    setNextNumber(computedNext);
    notify(`已按从上到下、从左到右顺序重排序号为 1–${currentItems.length}`);
  }, [commit, history.current, notify]);

  const updateMarkerDimension = useCallback(
    (markerId: string, dimension: MarkerDimension | undefined) => {
      commit((items) =>
        items.map((m) => {
          if (m.id !== markerId) return m;
          if (!dimension) {
            const { dimension: _removed, ...rest } = m;
            return rest;
          }
          return { ...m, dimension };
        }),
      );
    },
    [commit],
  );

  const applyActiveToleranceStandard = useCallback(
    (
      standardId: string,
      standardsOverride?: typeof preferences.toleranceStandards,
      options?: { silent?: boolean },
    ) => {
      const pool = standardsOverride ?? preferences.toleranceStandards;
      const std = resolveActiveToleranceStandard(pool, standardId);
      setPreferences((p) => ({
        ...p,
        ...(standardsOverride ? { toleranceStandards: standardsOverride } : {}),
        activeToleranceStandardId: std.id,
      }));
      // Recompute stored 'standard' markers to keep draft & UI synchronized
      let updatedCount = 0;
      let totalMarkers = 0;
      commit((items) => {
        totalMarkers = items.length;
        let changed = false;
        const next = items.map((m) => {
          if (!m.dimension || m.dimension.sourceKind !== 'standard') return m;
          const updated = recalculateMarkerDimension(m.dimension, std);
          if (updated === m.dimension) return m;
          changed = true;
          updatedCount++;
          return { ...m, dimension: updated };
        });
        return changed ? next : items;
      });
      if (!options?.silent) {
        if (updatedCount > 0) {
          notify(`已切换公差约定「${std.name}」并生效，已自动更新 ${updatedCount} 处未注公差`);
        } else if (totalMarkers > 0) {
          notify(`已切换公差约定「${std.name}」并生效，当前未注公差已同步`);
        } else {
          notify(`已切换公差约定「${std.name}」并生效，后续识别将按此标准计算`);
        }
      }
    },
    [commit, notify, preferences.toleranceStandards, setPreferences],
  );

  const ensureReadyOcrModel = useCallback(
    async (
      pendingAction:
        | { kind: 'region'; markerId?: string }
        | { kind: 'auto'; mode: AutoRecognizeMode },
      reason: string,
    ): Promise<OcrModelInfo | null> => {
      const models = await listOcrModels();
      if (!alive.current) return null;
      setOcrModels(models);
      const ready = resolveReadyOcrModel(models, preferences.activeOcrModelId);
      if (ready) {
        if (ready.id !== preferences.activeOcrModelId) {
          setPreferences((p) => ({ ...p, activeOcrModelId: ready.id }));
        }
        return ready;
      }
      pendingOcrActionRef.current = pendingAction;
      setOcrModelDialog({ mode: 'prompt', reason });
      return null;
    },
    [preferences.activeOcrModelId, setPreferences],
  );

  const openOcrModelManager = useCallback(async () => {
    setRecognizeMenuOpen(false);
    setSettings(false);
    try {
      const models = await listOcrModels();
      if (!alive.current) return;
      setOcrModels(models);
      pendingOcrActionRef.current = null;
      setOcrModelDialog({ mode: 'manage' });
    } catch (e) {
      notify(`读取 OCR 模型列表失败：${e instanceof Error ? e.message : String(e)}`, true);
    }
  }, [notify]);

  const activateRegionOcrTool = useCallback(
    (targetMarkerId?: string) => {
      setOcrTargetMarkerId(targetMarkerId ?? null);
      setTemporaryTool('ocr-region');
      if (preferences.viewMode === 'original') {
        setPreferences((p) => ({ ...p, viewMode: 'balloon' }));
      }
      const target = targetMarkerId
        ? history.current.current.items.find((m) => m.id === targetMarkerId)
        : undefined;
      notify(
        target
          ? `请在图纸上拖动框选序号 #${target.number} 的尺寸区域（右键或 Esc 退出）`
          : '请在图纸上拖动框选要 RapidOCR 识别的尺寸区域（右键或 Esc 退出）',
      );
    },
    [preferences.viewMode, setPreferences, history.current, notify],
  );

  const startRegionOcr = useCallback(
    async (targetMarkerId?: string) => {
      if (!sessionRef.current || busy || recognizing) return;
      setRecognizeMenuOpen(false);
      try {
        const ready = await ensureReadyOcrModel(
          { kind: 'region', markerId: targetMarkerId },
          '框选 OCR 调用本地离线 RapidOCR 模型，首次使用前请先选择并下载模型（下载后永久离线可用）。',
        );
        if (!ready) return;
        activateRegionOcrTool(targetMarkerId);
      } catch (e) {
        notify(`检查 OCR 模型失败：${e instanceof Error ? e.message : String(e)}`, true);
      }
    },
    [busy, recognizing, ensureReadyOcrModel, activateRegionOcrTool, notify],
  );

  const handleOcrRegionSelect = useCallback(
    async (pageNumber: number, rect: { x: number; y: number; width: number; height: number }) => {
      const current = sessionRef.current;
      if (!current || recognizing || exportController.current) return;
      stopRevealAnimation(false);
      const targetId = ocrTargetMarkerId;
      const readyModel = await ensureReadyOcrModel(
        { kind: 'region', markerId: targetId ?? undefined },
        '本地 OCR 模型尚未就绪，请先选择并下载模型。',
      );
      if (!readyModel) return;

      const ac = new AbortController();
      exportController.current = ac;
      setRecognizing(true);
      setJob({ label: `正在运行本地 ${readyModel.name} 识别选中区域…`, progress: 35, kind: 'ocr' });
      try {
        const { runRapidOcrOnRegion } = await import('./core/rapidocr-client');
        const res = await runRapidOcrOnRegion(current, pageNumber, rect, activeStandard, {
          modelId: readyModel.id,
          gdtBlank: preferences.gdtBlankMode,
          signal: ac.signal,
        });
        ac.signal.throwIfAborted();

        const sidebarWasClosed = !sidebarOpenRef.current;
        const cleanRegionText = res.rawCombinedText.replace(/\s+/g, ' ').trim();
        const isLineHallucination = /^[一二三丨|—\-_=~·.,:;'"`!?()[\]{}\\/+\s]+$/.test(cleanRegionText);
        const isMeaningfulManualText =
          cleanRegionText.length > 0 &&
          !isLineHallucination &&
          ((/\d/.test(cleanRegionText) && cleanRegionText.replace(/\s+/g, '').length >= 2) ||
            (cleanRegionText.match(/[\u4e00-\u9fa5A-Za-z]/g)?.length ?? 0) >= 2);
        const tightRegionBox = res.textBbox ?? rect;

        if (targetId) {
          // Single-target re-OCR for a specific existing marker
          let matchedDim: MarkerDimension | null = null;
          if (res.candidates.length > 0) {
            const best = [...res.candidates].sort(
              (a, b) =>
                b.highlightBbox.width * b.highlightBbox.height -
                a.highlightBbox.width * a.highlightBbox.height,
            )[0];
            matchedDim = { ...best.dimension };
          } else if (cleanRegionText) {
            const fallback = parseDimensionText(cleanRegionText, activeStandard, {
              gdtBlank: preferences.gdtBlankMode,
            });
            if (fallback) {
              matchedDim = { ...fallback.dimension, bbox: tightRegionBox };
            } else if (isMeaningfulManualText) {
              matchedDim = {
                rawText: cleanRegionText,
                nominal: null,
                tolPlus: null,
                tolMinus: null,
                sourceKind: 'manual',
                bbox: tightRegionBox,
              };
            }
          }

          if (!matchedDim) {
            notify('选中区域未识别到有效尺寸或文字（空白或线条区域已自动过滤）', true);
            return;
          }

          let updatedMarker: Marker | null = null;
          commit((items) =>
            items.map((m) => {
              if (m.id !== targetId) return m;
              const next = { ...m, dimension: matchedDim! };
              updatedMarker = next;
              return next;
            }),
          );
          setSelected(new Set([targetId]));
          setTemporaryTool(null);
          setOcrTargetMarkerId(null);
          setSidebarOpen(true);
          setSidebarTab('markers');
          if (updatedMarker) {
            focusMarkerCentered(updatedMarker, sidebarWasClosed ? 240 : 40);
          }
          const summary = formatDimensionSummary(matchedDim);
          notify(
            summary
              ? `序号 #${(updatedMarker as Marker | null)?.number ?? ''} 区域识别成功：${summary}`
              : `序号 #${(updatedMarker as Marker | null)?.number ?? ''} 识别原文「${matchedDim.rawText}」，可双击微调数值`,
          );
          return;
        }

        // Free marquee OCR: recognize ALL valid dimension candidates inside the dragged box!
        let validCandidates = res.candidates.filter(
          (c) => c.dimension.nominal !== null || c.dimension.sourceKind === 'gdt',
        );

        // Single-dimension combined fallback, or genuine manual callout text (e.g. "刻章区域", technical notes)
        if (!validCandidates.length && cleanRegionText) {
          const fallback = parseDimensionText(cleanRegionText, activeStandard, {
            gdtBlank: preferences.gdtBlankMode,
          });
          if (fallback) {
            validCandidates = [
              {
                id: `ocr-fallback-${Date.now()}`,
                page: pageNumber,
                rawText: cleanRegionText,
                dimension: { ...fallback.dimension, bbox: tightRegionBox },
                fullBbox: tightRegionBox,
                highlightBbox: tightRegionBox,
                orientation: tightRegionBox.height > tightRegionBox.width * 1.35 ? 270 : 0,
                excludedFromAuto: false,
              },
            ];
          } else if (isMeaningfulManualText) {
            validCandidates = [
              {
                id: `ocr-text-${Date.now()}`,
                page: pageNumber,
                rawText: cleanRegionText,
                dimension: {
                  rawText: cleanRegionText,
                  nominal: null,
                  tolPlus: null,
                  tolMinus: null,
                  sourceKind: 'manual',
                  bbox: tightRegionBox,
                },
                fullBbox: tightRegionBox,
                highlightBbox: tightRegionBox,
                orientation: tightRegionBox.height > tightRegionBox.width * 1.35 ? 270 : 0,
                excludedFromAuto: false,
              },
            ];
          }
        }

        if (!validCandidates.length) {
          notify('选中区域未识别到有效尺寸或文字（空白或线条区域已自动过滤）', true);
          return;
        }

        // Deduplicate against existing markers on the same page so dragging near an existing
        // capture box border never creates duplicate ghost markers.
        const existingOnPage = history.current.current.items.filter((m) => m.page === pageNumber);
        const freshCandidates = validCandidates.filter((cand) => {
          const cb = cand.highlightBbox;
          const cx = cb.x + cb.width / 2;
          const cy = cb.y + cb.height / 2;
          return !existingOnPage.some((em) => {
            const eb = em.dimension?.bbox;
            if (!eb) return false;
            if (rectsOverlapRatio(cb, eb) >= 0.4) return true;
            const insideExisting =
              cx >= eb.x - 1 && cx <= eb.x + eb.width + 1 && cy >= eb.y - 1 && cy <= eb.y + eb.height + 1;
            const ex = eb.x + eb.width / 2;
            const ey = eb.y + eb.height / 2;
            const existingInsideCand =
              ex >= cb.x - 1 && ex <= cb.x + cb.width + 1 && ey >= cb.y - 1 && ey <= cb.y + cb.height + 1;
            return insideExisting || existingInsideCand;
          });
        });

        if (!freshCandidates.length) {
          notify('选中区域内的尺寸均已存在标注，无需重复添加');
          return;
        }

        const pageInfo = current.pages[pageNumber - 1];
        const startNum = nextNumberRef.current;
        const pageAnalysis = await ensurePageVectorAnalysis(current, pageNumber).catch(() => null);
        const placed = buildAutoBalloonMarkers(
          freshCandidates,
          pageInfo.width,
          pageInfo.height,
          defaults,
          startNum,
          existingOnPage,
          createId,
          {
            reserveTagSpace: preferences.showDimensionLabels,
            textObstacles: pageAnalysis?.nonDimensionTextBoxes,
            inkGrid: pageAnalysis?.inkGrid,
          },
        );

        if (!placed.length) {
          notify('选中区域未识别到有效尺寸数据', true);
          return;
        }

        const lastMarker = placed[placed.length - 1];
        commit((items) => [...items, ...placed]);
        setNextNumber(startNum + placed.length);
        setSelected(new Set([lastMarker.id]));
        setPreferences((p) => ({
          ...p,
          viewMode: 'balloon',
          showBalloons: true,
          showDimensionHighlights: true,
          showLeaderLines: true,
        }));
        setSidebarOpen(true);
        setSidebarTab('markers');

        // Auto-center viewport on the last generated marker after the sidebar expands
        focusMarkerCentered(lastMarker, sidebarWasClosed ? 240 : 40);

        if (placed.length === 1) {
          const summary = formatDimensionSummary(lastMarker.dimension);
          notify(
            summary
              ? `已新建序号 #${lastMarker.number}（识别：${summary}）`
              : lastMarker.dimension?.rawText
                ? `已新建序号 #${lastMarker.number}（文本项「${lastMarker.dimension.rawText}」，可双击编辑数值）`
                : `已新建序号 #${lastMarker.number}`,
          );
        } else {
          notify(
            `框选 OCR 识别完成：共新增 ${placed.length} 处尺寸（序号 #${placed[0].number}–#${lastMarker.number}）`,
          );
        }
      } catch (e) {
        if (!ac.signal.aborted) {
          notify(`区域 OCR 失败：${e instanceof Error ? e.message : String(e)}`, true);
        }
      } finally {
        exportController.current = null;
        setRecognizing(false);
        setJob(null);
      }
    },
    [
      recognizing,
      stopRevealAnimation,
      ocrTargetMarkerId,
      ensureReadyOcrModel,
      activeStandard,
      preferences.gdtBlankMode,
      commit,
      defaults,
      ensurePageVectorAnalysis,
      focusMarkerCentered,
      history.current,
      notify,
      preferences.showDimensionLabels,
      setPreferences,
    ],
  );

  const runAutoRecognize = useCallback(
    async (mode: AutoRecognizeMode) => {
      const current = sessionRef.current;
      if (!current || recognizing || busy || exportController.current) return;
      setRecognizeMenuOpen(false);
      setKeyMenuOpen(false);

      const isKeyMode =
        mode === 'key-current' || mode === 'key-all' || mode === 'key-ocr-current';
      const forceFullOcr = mode === 'ocr-full-current' || mode === 'key-ocr-current';

      let cachedReadyOcrModel: OcrModelInfo | null = null;
      if (forceFullOcr) {
        try {
          cachedReadyOcrModel = await ensureReadyOcrModel(
            { kind: 'auto', mode },
            isKeyMode
              ? '强制整页 RapidOCR 重点尺寸识别需要先下载本地离线 RapidOCR 模型（仅首次下载）。'
              : '强制整页 OCR 识别需要先下载本地离线 RapidOCR 模型（仅首次下载）。',
          );
          if (!cachedReadyOcrModel) return;
        } catch (e) {
          notify(`检查 OCR 模型失败：${e instanceof Error ? e.message : String(e)}`, true);
          return;
        }
      }

      const ac = new AbortController();
      exportController.current = ac;
      setRecognizing(true);
      try {
        if (mode === 'bind-existing') {
          const existing = history.current.current.items;
          if (!existing.length) {
            notify('当前还没有已有序号，可直接选择“全自动打序号并识别”');
            return;
          }
          const pagesToScan = [...new Set(existing.map((m) => m.page))].sort((a, b) => a - b);
          const analyses = new Map<number, PageVectorAnalysis>();
          let ocrFallbackCount = 0;

          for (const p of pagesToScan) {
            ac.signal.throwIfAborted();
            let a = await ensurePageVectorAnalysis(current, p);
            if (!a.isVectorPage) {
              if (!cachedReadyOcrModel) {
                cachedReadyOcrModel = await ensureReadyOcrModel(
                  { kind: 'auto', mode },
                  `检测到第 ${p} 页为扫描或文字转曲图纸，需要下载本地 OCR 模型才能完成识别。`,
                );
                if (!cachedReadyOcrModel) return;
              }
              const { runRapidOcrOnFullPage } = await import('./core/rapidocr-client');
              a = await runRapidOcrOnFullPage(current, p, activeStandard, {
                modelId: cachedReadyOcrModel.id,
                gdtBlank: preferences.gdtBlankMode,
                signal: ac.signal,
                onProgress: (progress, label) => setJob({ progress, label, kind: 'ocr' }),
              });
              ocrFallbackCount++;
            }
            analyses.set(p, a);
          }

          // Exclusive 1-to-1 optimal assignment per page so two balloons NEVER share one dimension!
          const bindingByMarkerId = new Map<string, MarkerDimension>();
          for (const p of pagesToScan) {
            const analysis = analyses.get(p);
            if (!analysis) continue;
            const pageMarkers = existing.filter(
              (m) =>
                m.page === p &&
                !(m.dimension?.sourceKind === 'manual' && m.dimension.nominal !== null),
            );
            const matched = bindMarkersToCandidatesExclusive(
              pageMarkers,
              analysis.allCandidates,
              54,
            );
            matched.forEach((cand, markerId) => {
              bindingByMarkerId.set(markerId, { ...cand.dimension });
            });
          }

          commit((items) =>
            items.map((m) => {
              const bound = bindingByMarkerId.get(m.id);
              if (bound) return { ...m, dimension: bound };
              if (m.dimension?.sourceKind === 'manual' && m.dimension.nominal !== null) return m;
              // Clear stale duplicate bindings on unmatched markers so user clearly sees what needs Region OCR
              if (m.dimension) {
                const { dimension: _cleared, ...rest } = m;
                return rest;
              }
              return m;
            }),
          );
          setPreferences((p) => ({
            ...p,
            viewMode: 'balloon',
            showDimensionHighlights: true,
          }));
          setSidebarOpen(true);
          setSidebarTab('markers');
          const unmatched = existing.length - bindingByMarkerId.size;
          notify(
            `一对一识别完成：已绑定 ${bindingByMarkerId.size} / ${existing.length} 个序号` +
              (ocrFallbackCount ? `（含 ${ocrFallbackCount} 页非矢量 RapidOCR）` : '') +
              (unmatched > 0 ? `；剩余 ${unmatched} 个可点右侧框选 OCR 补录` : ''),
          );
          return;
        }

        const targetPages =
          mode === 'auto-all' || mode === 'key-all'
            ? current.pages.map((p) => p.number)
            : [currentPage];

        const existingItems = history.current.current.items;
        const keptOtherPages =
          mode === 'auto-all' || mode === 'key-all'
            ? []
            : existingItems.filter((m) => m.page !== currentPage);

        const created: Marker[] = [];
        let runningNumber =
          keptOtherPages.length > 0 ? computeNextNumber(keptOtherPages) : 1;
        let ocrPagesUsed = 0;
        let gdtCount = 0;
        let diamCount = 0;
        let radiusCount = 0;
        let keyBracketCount = 0;
        let keyScCount = 0;
        let keyCcCount = 0;

        const autoStyle = scaleLinkedStyle(
          defaults,
          defaults,
          'size',
          preferences.autoBalloonSize,
          { size: true, textSize: true, borderWidth: true },
        );

        for (const pageNum of targetPages) {
          ac.signal.throwIfAborted();
          let analysis = forceFullOcr ? null : await ensurePageVectorAnalysis(current, pageNum);
          if (!analysis || !analysis.isVectorPage) {
            if (!cachedReadyOcrModel) {
              cachedReadyOcrModel = await ensureReadyOcrModel(
                { kind: 'auto', mode },
                `检测到第 ${pageNum} 页为扫描或文字转曲图纸，需要下载本地 OCR 模型才能完成自动识别。`,
              );
              if (!cachedReadyOcrModel) return;
            }
            const { runRapidOcrOnFullPage } = await import('./core/rapidocr-client');
            analysis = await runRapidOcrOnFullPage(current, pageNum, activeStandard, {
              modelId: cachedReadyOcrModel.id,
              gdtBlank: preferences.gdtBlankMode,
              signal: ac.signal,
              onProgress: (progress, label) => setJob({ progress, label, kind: 'ocr' }),
            });
            ocrPagesUsed++;
          }
          const pageInfo = current.pages[pageNum - 1];
          const targetCandidates = isKeyMode
            ? filterKeyDimensionCandidates(analysis.autoCandidates, preferences.keySymbolFilter)
            : analysis.autoCandidates;
          const placed = buildAutoBalloonMarkers(
            targetCandidates,
            pageInfo.width,
            pageInfo.height,
            autoStyle,
            runningNumber,
            [],
            createId,
            {
              reserveTagSpace: preferences.showDimensionLabels,
              textObstacles: analysis.nonDimensionTextBoxes,
              inkGrid: analysis.inkGrid,
            },
          );
          gdtCount += placed.filter((m) => m.dimension?.sourceKind === 'gdt').length;
          diamCount += placed.filter(
            (m) => m.dimension?.featureSymbol === 'Ø' || m.dimension?.featureSymbol === 'SØ',
          ).length;
          radiusCount += placed.filter(
            (m) => m.dimension?.featureSymbol === 'R' || m.dimension?.featureSymbol === 'SR',
          ).length;
          for (const m of placed) {
            const kKind = classifyKeySymbolPrefix(m.dimension?.prefixTag);
            if (kKind === 'bracket') keyBracketCount++;
            else if (kKind === 'sc') keyScCount++;
            else if (kKind === 'cc') keyCcCount++;
          }
          created.push(...placed);
          runningNumber += placed.length;
        }

        if (!created.length) {
          if (isKeyMode) {
            const enabledSyms = KEY_CHARACTERISTIC_SYMBOLS.filter(
              (s) => preferences.keySymbolFilter[s.kind],
            )
              .map((s) => s.glyph)
              .join('、');
            notify(
              `未在目标页面识别到带「${enabledSyms || '【3】、▽、▼'}」符号的重点尺寸，可检查符号开关或尝试强制 RapidOCR 识别`,
              true,
            );
          } else {
            notify('未在目标页面识别到有效工程尺寸，可使用「框选区域 OCR」手动补标', true);
          }
          return;
        }

        const merged = [...keptOtherPages, ...created];
        const finalRes = renumberMarkersByReadingOrder(merged, 1);
        const createdIds = new Set(created.map((m) => m.id));
        const orderedNewlyCreated = finalRes.items
          .filter((m) => createdIds.has(m.id))
          .sort((a, b) => a.number - b.number);
        const keptIds = finalRes.items.filter((m) => !createdIds.has(m.id)).map((m) => m.id);
        const sidebarWasClosed = !sidebarOpenRef.current;

        commit(() => finalRes.items);
        setNextNumber(finalRes.nextNumber);
        setSelected(new Set());
        setPreferences((p) => ({
          ...p,
          viewMode: 'balloon',
          showBalloons: true,
          showDimensionHighlights: true,
          showLeaderLines: true,
        }));
        setSidebarOpen(true);
        setSidebarTab('markers');

        const breakdown: string[] = [];
        if (isKeyMode) {
          if (keyBracketCount) breakdown.push(`${keyBracketCount} 处 【N】/[N]`);
          if (keyScCount) breakdown.push(`${keyScCount} 处 ▽ SC`);
          if (keyCcCount) breakdown.push(`${keyCcCount} 处 ▼ CC`);
          if (gdtCount) breakdown.push(`${gdtCount} 处特殊符号`);
        } else {
          const totalKeys = keyBracketCount + keyScCount + keyCcCount;
          if (totalKeys) breakdown.push(`${totalKeys} 处重点尺寸`);
          if (gdtCount) breakdown.push(`${gdtCount} 处特殊符号`);
          if (diamCount) breakdown.push(`${diamCount} 处 Ø 直径`);
          if (radiusCount) breakdown.push(`${radiusCount} 处 R 半径`);
        }
        const summaryMsg =
          (isKeyMode
            ? `重点尺寸识别完成：共标注 ${created.length} 处重点尺寸`
            : `自动识别完成：共标注 ${created.length} 处尺寸`) +
          (breakdown.length ? `（含 ${breakdown.join('、')}）` : '') +
          (ocrPagesUsed ? ` · 已自动启用本地 RapidOCR 处理 ${ocrPagesUsed} 页扫描/转曲图纸` : '');

        if (preferences.revealAnimationEnabled && orderedNewlyCreated.length > 0) {
          startRevealAnimation(keptIds, orderedNewlyCreated, summaryMsg, {
            speedMs: preferences.revealAnimationSpeed,
            followCamera: preferences.revealFollowCamera,
            sidebarWasClosed,
          });
        } else {
          notify(summaryMsg);
        }
      } catch (e) {
        if (!ac.signal.aborted) {
          notify(`识别失败：${e instanceof Error ? e.message : String(e)}`, true);
        }
      } finally {
        exportController.current = null;
        setRecognizing(false);
        setJob(null);
      }
    },
    [
      activeStandard,
      busy,
      commit,
      currentPage,
      defaults,
      ensurePageVectorAnalysis,
      ensureReadyOcrModel,
      history.current,
      notify,
      preferences.autoBalloonSize,
      preferences.gdtBlankMode,
      preferences.keySymbolFilter,
      preferences.revealAnimationEnabled,
      preferences.revealAnimationSpeed,
      preferences.revealFollowCamera,
      preferences.showDimensionLabels,
      recognizing,
      setPreferences,
      startRevealAnimation,
    ],
  );

  const changeStyle = useCallback(
    (value: Partial<MarkerStyle>, sourceKey?: LinkedStyleKey) => {
      const apply = (style: MarkerStyle): MarkerStyle => {
        if (sourceKey && typeof value[sourceKey] === 'number') {
          return scaleLinkedStyle(style, style, sourceKey, value[sourceKey]!, linkedFields);
        }
        return { ...style, ...value };
      };
      const equal = (a: MarkerStyle, b: MarkerStyle) =>
        (Object.keys(DEFAULT_STYLE) as (keyof MarkerStyle)[]).every((key) => a[key] === b[key]);
      commitSnapshot((state) => {
        const nextDefaults = apply(state.defaults);
        const next = state.items.map((a) => {
          if (!selected.has(a.id)) return a;
          const style = apply(a);
          return equal(style, a) ? a : { ...a, ...style };
        });
        return {
          defaults: equal(state.defaults, nextDefaults) ? state.defaults : nextDefaults,
          items: next.every((a, i) => a === state.items[i]) ? state.items : next,
        };
      });
    },
    [commitSnapshot, linkedFields, selected],
  );

  const resizeContext = useRef<{
    token: object;
    selected: Set<string>;
    linkedKey: string;
    group: object;
  } | null>(null);
  const keyboardResize = useRef<{ code: string; token: object } | null>(null);

  const resizeMarkers = useCallback(
    (delta: number, token: object) => {
      if (
        !selected.size ||
        busy ||
        !session ||
        hostOverlayOpen ||
        document.querySelector('.folio-workbench [role="dialog"]')
      )
        return;
      const linkedKey = serializeLinkedFields(linkedFields);
      let context = resizeContext.current;
      if (
        !context ||
        context.token !== token ||
        context.selected !== selected ||
        context.linkedKey !== linkedKey
      ) {
        context = { token, selected, linkedKey, group: {} };
        resizeContext.current = context;
      }
      commitSnapshot((state, baseline) => {
        const original = new Map(baseline.items.map((a) => [a.id, a]));
        const items = state.items.map((a) =>
          selected.has(a.id) ? resizeStyle(a, original.get(a.id) ?? a, delta, linkedFields) : a,
        );
        if (items.every((a, i) => a === state.items[i])) return state;
        const activeMarker = findLastMatching(items, (a) => selected.has(a.id));
        if (!activeMarker) return state;
        const sizeLinked = linkedFields.size && isLinkActive(linkedFields);
        return {
          items,
          defaults: {
            ...state.defaults,
            size: activeMarker.size,
            textSize:
              sizeLinked && linkedFields.textSize ? activeMarker.textSize : state.defaults.textSize,
            borderWidth:
              sizeLinked && linkedFields.borderWidth
                ? activeMarker.borderWidth
                : state.defaults.borderWidth,
          },
        };
      }, context.group);
    },
    [busy, commitSnapshot, hostOverlayOpen, linkedFields, selected, session],
  );

  const editMarker = useCallback(
    (id: string) => {
      const a = history.current.current.items.find((a) => a.id === id);
      if (a) {
        const resolved = a.dimension
          ? recalculateMarkerDimension(a.dimension, activeStandard)
          : undefined;
        setEditing(id);
        setEditValue(String(a.number));
        setEditNominal(formatNumberCompact(resolved?.nominal));
        setEditTolPlus(formatNumberCompact(resolved?.tolPlus));
        setEditTolMinus(formatNumberCompact(resolved?.tolMinus));
        setEditSourceKind(resolved?.sourceKind ?? 'manual');
        setEditRawText(resolved?.rawText ?? '');
        setEditPrefixTag(resolved?.prefixTag ?? '');
        setEditGdtSymbol(
          canonicalizeGdtSymbol(resolved?.gdtSymbol, { allowLooseAliases: true }) ?? '⏥',
        );
        setEditGdtDiameterZone(Boolean(resolved?.gdtDiameterZone));
        setEditGdtDatum(resolved?.gdtDatum ?? '');
        setEditFeatureSymbol(resolved?.featureSymbol ?? '');
      }
    },
    [history.current, activeStandard],
  );

  function confirmNumber() {
    const value = Number(editValue);
    if (!Number.isSafeInteger(value) || value < 0 || value > 999999) {
      notify('请输入 0 至 999999 之间的整数', true);
      return;
    }
    const nomStr = editNominal.trim();
    const tpStr = editTolPlus.trim();
    const tmStr = editTolMinus.trim();
    const nom = nomStr === '' ? null : Number(nomStr);
    const tp = tpStr === '' ? null : Number(tpStr);
    const tm = tmStr === '' ? null : Number(tmStr);
    if (
      (nomStr !== '' && !Number.isFinite(nom)) ||
      (tpStr !== '' && !Number.isFinite(tp)) ||
      (tmStr !== '' && !Number.isFinite(tm))
    ) {
      notify('尺寸与公差必须是有效数字或留空', true);
      return;
    }

    commit((items) =>
      items.map((a) => {
        if (a.id !== editing) return a;
        const hasAnyDim =
          nom !== null ||
          tp !== null ||
          tm !== null ||
          editRawText.trim() !== '' ||
          editSourceKind === 'gdt';
        if (!hasAnyDim) {
          const { dimension: _removed, ...rest } = a;
          return { ...rest, number: value };
        }
        const cleanedDatum = editGdtDatum
          .trim()
          .toUpperCase()
          .replace(/[\s,;/]+/g, '|')
          .replace(/^\|+|\|+$/g, '');
        const cleanedPrefix = editPrefixTag.trim();
        const nextDim: MarkerDimension = {
          ...(cleanedPrefix ? { prefixTag: cleanedPrefix } : {}),
          ...(a.dimension?.bbox ? { bbox: a.dimension.bbox } : {}),
          rawText: editRawText.trim() || a.dimension?.rawText || nomStr,
          nominal: nom,
          tolPlus: tp,
          tolMinus: tm,
          sourceKind: editSourceKind,
          ...(editSourceKind === 'gdt'
            ? {
                gdtSymbol: editGdtSymbol,
                ...(editGdtDiameterZone ? { gdtDiameterZone: true } : {}),
                ...(cleanedDatum ? { gdtDatum: cleanedDatum } : {}),
              }
            : editFeatureSymbol
              ? { featureSymbol: editFeatureSymbol }
              : {}),
        };
        return { ...a, number: value, dimension: nextDim };
      }),
    );
    setEditing(null);
    notify(`序号 ${value} 已保存`);
  }

  async function runExcelExport(options: ExcelExportOptions) {
    const current = session;
    if (!current || job || exportController.current) return false;
    if (current.resourceErrors.size && options.embedImage) {
      notify('字体资源不完整，请重新加载文档后再导出带图 Excel', true);
      return false;
    }
    const next = new AbortController();
    exportController.current = next;
    setExcelExportDialog(false);
    setJob({ label: '正在生成三坐标数据表…', progress: 10, kind: 'export' });
    try {
      const [{ download, renderAnnotatedPageForExcel }, { buildCmmExcelBlob }] = await Promise.all([
        import('./core/export'),
        import('./core/cmm-excel'),
      ]);
      const std = resolveActiveToleranceStandard(preferences.toleranceStandards, options.standardId);
      const embeddedImages = [];
      let capped = false;
      if (options.embedImage && options.embedPages.length) {
        for (let i = 0; i < options.embedPages.length; i++) {
          next.signal.throwIfAborted();
          const pageNum = options.embedPages[i];
          const baseProgress = 15 + (i / options.embedPages.length) * 65;
          const span = 65 / options.embedPages.length;
          setJob({
            label: `正在按所选画质渲染第 ${pageNum} 页标注图（${i + 1}/${options.embedPages.length}）…`,
            progress: Math.round(baseProgress),
            kind: 'export',
          });
          const rendered = await renderAnnotatedPageForExcel(
            current,
            markers,
            pageNum,
            next.signal,
            {
              format: options.imageFormat,
              dpi: options.dpi,
              quality: options.quality,
              budgetMode: options.budgetMode,
            },
            (fraction, tiled) => {
              if (tiled) {
                setJob({
                  label: `正在分块渲染第 ${pageNum} 页标注图（${Math.floor(fraction * 100)}%）…`,
                  progress: Math.round(baseProgress + fraction * span),
                  kind: 'export',
                });
              }
            },
          );
          capped ||= Boolean(rendered.capped);
          embeddedImages.push(rendered);
        }
      }
      setJob({ label: '正在写入三坐标模板…', progress: 88, kind: 'export' });
      const blob = await buildCmmExcelBlob({
        markers,
        standard: std,
        embeddedImages,
      });
      next.signal.throwIfAborted();
      const saved = await download(blob, `${current.name}_三坐标数据.xlsx`);
      if (saved.status === 'cancelled') return false;
      setPreferences((p) => ({
        ...p,
        imageExport: {
          ...p.imageExport,
          embedImageInExcel: options.embedImage,
          format: options.embedImage ? options.imageFormat : p.imageExport.format,
          dpi: options.embedImage ? options.dpi : p.imageExport.dpi,
          quality: options.embedImage ? options.quality : p.imageExport.quality,
          budgetMode: options.embedImage ? options.budgetMode : p.imageExport.budgetMode,
        },
      }));
      notify(
        options.embedImage
          ? capped
            ? `已导出三坐标数据表（含 ${markers.length} 条数据与右侧标注图；部分大页面已降低分辨率以控制内存）`
            : `已导出三坐标数据表（含 ${markers.length} 条数据与右侧标注图）`
          : `已导出三坐标数据表（含 ${markers.length} 条数据）`,
      );
      return true;
    } catch (e) {
      if (!next.signal.aborted)
        notify(`导出 Excel 失败：${e instanceof Error ? e.message : String(e)}`, true);
      return false;
    } finally {
      exportController.current = null;
      setJob(null);
    }
  }

  async function runExport(options?: ImageOptions) {
    const current = session;
    if (!current || job || exportController.current) return false;
    if (current.resourceErrors.size && options) {
      notify('字体资源不完整，请重新加载文档后再导出图片', true);
      return false;
    }
    const next = new AbortController();
    exportController.current = next;
    setExportDialog(false);
    setJob({
      label: options ? '正在准备图片…' : '正在生成带标注的 PDF…',
      progress: 0,
      kind: 'export',
    });
    try {
      const { download, exportPdf, exportImages, renderAnnotatedPageForExcel } = await import(
        './core/export'
      );
      if (options) {
        const result = await exportImages(
          current,
          markers,
          options,
          next.signal,
          (value, label) => setJob({ progress: value, label, kind: 'export' }),
        );
        const saved = await download(result.blob, result.name);
        if (saved.status === 'cancelled') return false;

        let excelSaved = false;
        if (options.exportExcel) {
          setJob({ label: '正在同步生成三坐标数据表…', progress: 92, kind: 'export' });
          const { buildCmmExcelBlob } = await import('./core/cmm-excel');
          const std = resolveActiveToleranceStandard(
            preferences.toleranceStandards,
            options.toleranceStandardId ?? preferences.activeToleranceStandardId,
          );
          let embeddedImages = result.embeddedImages ?? [];
          if (options.embedImageInExcel && !embeddedImages.length) {
            embeddedImages = [];
            for (let i = 0; i < options.pages.length; i++) {
              next.signal.throwIfAborted();
              const pageNum = options.pages[i];
              setJob({
                label: `正在按同等画质生成第 ${pageNum} 页 Excel 标注图（${i + 1}/${options.pages.length}）…`,
                progress: 91 + Math.round(((i + 0.5) / options.pages.length) * 7),
                kind: 'export',
              });
              embeddedImages.push(
                await renderAnnotatedPageForExcel(current, markers, pageNum, next.signal, {
                  format: options.format,
                  dpi: options.dpi,
                  quality: options.quality,
                  budgetMode: options.budgetMode,
                }),
              );
            }
          }
          const excelBlob = await buildCmmExcelBlob({
            markers,
            standard: std,
            embeddedImages,
          });
          next.signal.throwIfAborted();
          const resExcel = await download(excelBlob, `${current.name}_三坐标数据.xlsx`);
          excelSaved = resExcel.status !== 'cancelled';
        }

        notify(
          result.capped
            ? `导出完成${excelSaved ? '（含三坐标数据表）' : ''}。部分大页面已降低分辨率以控制内存。`
            : `已导出 ${options.pages.length} 页图片${excelSaved ? '及三坐标数据表 (.xlsx)' : ''}`,
        );
      } else {
        const editable = preferences.editablePdf;
        const blob = await exportPdf(current, markers, next.signal, { editable, nextNumber });
        next.signal.throwIfAborted();
        const saved = await download(blob, `${current.name}_已标记.pdf`);
        if (saved.status === 'cancelled') return false;
        notify(
          editable
            ? 'PDF 已保存，再次导入可继续编辑序号与尺寸数据'
            : '普通 PDF 已导出，序号已固定在页面中',
        );
      }
      return true;
    } catch (e) {
      if (!next.signal.aborted)
        notify(`导出失败：${e instanceof Error ? e.message : String(e)}`, true);
      return false;
    } finally {
      exportController.current = null;
      setJob(null);
    }
  }

  const actions = useRef({
    active,
    hostOverlayOpen,
    session,
    job,
    busy,
    selected,
    markers,
    undo,
    redo,
    runExport,
    deleteMarkers,
    resizeMarkers,
    triggerPickPdf,
  });
  actions.current = {
    active,
    hostOverlayOpen,
    session,
    job,
    busy,
    selected,
    markers,
    undo,
    redo,
    runExport,
    deleteMarkers,
    resizeMarkers,
    triggerPickPdf,
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!actions.current.active || actions.current.hostOverlayOpen) return;
      const target = e.target as HTMLElement;
      const command = e.ctrlKey || e.metaKey,
        k = e.key.toLowerCase();
      if (e.isComposing) return;
      // File commands also work while a property field has focus (macOS / Windows).
      if (command && (k === 's' || k === 'o')) {
        e.preventDefault();
        if (
          actions.current.busy ||
          document.querySelector('.folio-workbench [role="dialog"]')
        )
          return;
        if (k === 'o') {
          void actions.current.triggerPickPdf();
          return;
        }
        if (actions.current.session) {
          target.blur();
          requestAnimationFrame(() => void actions.current.runExport());
        }
        return;
      }
      if (
        /INPUT|SELECT|TEXTAREA/.test(target.tagName) ||
        target.isContentEditable ||
        target.closest('[role="dialog"]') ||
        document.querySelector('.folio-workbench [role="dialog"]')
      )
        return;
      const { session, busy, selected, markers, undo, redo, deleteMarkers } = actions.current;
      if (!session || busy) return;
      if (command && k === 'z') {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
      } else if (command && k === 'y') {
        e.preventDefault();
        redo();
      } else if (command && k === 'a') {
        e.preventDefault();
        setSelected(new Set(markers.map((a) => a.id)));
      } else if (command && k === '0') {
        e.preventDefault();
        viewer.current?.fit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        stopRevealAnimation(true);
        exitMarkerMode();
        viewer.current?.focus();
      } else if (!command && ['n', 'v', 'h'].includes(k)) {
        e.preventDefault();
        setTool(k === 'n' ? 'marker' : k === 'v' ? 'select' : 'hand');
        viewer.current?.focus();
      } else if (!command && !e.altKey && k === 'w') {
        e.preventDefault();
        setWheelZoom((value) => !value);
      } else if (
        !command &&
        !e.altKey &&
        !e.shiftKey &&
        selected.size &&
        (e.code === 'BracketLeft' || e.code === 'BracketRight')
      ) {
        e.preventDefault();
        if (!e.repeat || keyboardResize.current?.code !== e.code)
          keyboardResize.current = { code: e.code, token: {} };
        actions.current.resizeMarkers(
          (e.code === 'BracketRight' ? 1 : -1) * (e.shiftKey ? 1 : 0.1),
          keyboardResize.current!.token,
        );
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteMarkers(selected);
      } else if (e.key.startsWith('Arrow') && selected.size) {
        e.preventDefault();
        const d = e.shiftKey ? 10 : 1;
        commit((items) =>
          items.map((a) =>
            selected.has(a.id)
              ? {
                  ...a,
                  x: clamp(
                    a.x + (e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0),
                    0,
                    session.pages[a.page - 1].width,
                  ),
                  y: clamp(
                    a.y + (e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0),
                    0,
                    session.pages[a.page - 1].height,
                  ),
                }
              : a,
          ),
        );
      }
    };
    const endResize = () => {
      keyboardResize.current = null;
    };
    document.addEventListener('keydown', key);
    document.addEventListener('keyup', endResize);
    window.addEventListener('blur', endResize);
    return () => {
      document.removeEventListener('keydown', key);
      document.removeEventListener('keyup', endResize);
      window.removeEventListener('blur', endResize);
    };
  }, [commit, setTool, exitMarkerMode, stopRevealAnimation]);

  function cancelJob() {
    controller.current?.abort();
    setPendingPaint(null);
    exportController.current?.abort();
    if (password) {
      password.resolve(null);
      setPassword(null);
    }
    notify('已取消操作');
  }

  function changeCompatibility() {
    if (!session || job) return;
    const original = new File([session.bytes.slice().buffer], `${session.name}.pdf`, {
      type: 'application/pdf',
    });
    setSettings(false);
    void openFile(original, markers, !session.compatibility, session.password, 'compatibility');
  }

  function retryResources() {
    if (!session || busy) return;
    setSettings(false);
    const original = new File([session.bytes.slice().buffer], `${session.name}.pdf`, {
      type: 'application/pdf',
    });
    void openFile(original, markers, session.compatibility, session.password, 'resources');
  }

  async function clearLocalDrafts() {
    if (busy || clearingDrafts) return;
    setClearingDrafts(true);
    setClearDraftError('');
    const wasReady = sourceReady.current,
      wasTarget = sessionTarget.current;
    try {
      clearTimeout(draftTimer.current);
      sourceReady.current = null;
      await draftWrites.current.catch(() => {});
      await clearDrafts();
      controller.current?.abort();
      exportController.current?.abort();
      sourceFailed.current = false;
      sessionTarget.current = null;
      viewState.current = null;
      setLastDraftId(undefined);
      rememberTabWorkspace({ screen: 'home' });
      setLibraryRevision((value) => value + 1);
      setSaveState('saved');
      setSession(null);
      replace([]);
      setSelected(new Set());
      setCurrentPage(1);
      setTool('select');
      setResourceErrors([]);
      setNextNumber(1);
      setInitialView(undefined);
      setJob(null);
      setPendingPaint(null);
      setConfirmClearDrafts(false);
      setSettings(false);
      notify('本机草稿已清除');
    } catch (error) {
      sourceReady.current = wasReady;
      sessionTarget.current = wasTarget;
      setClearDraftError(
        `清除失败：${error instanceof Error ? error.message : String(error)}。请重试。`,
      );
    } finally {
      setClearingDrafts(false);
    }
  }

  const resizeAllMarkersToSize = useCallback(
    (targetSize: number) => {
      const clamped = clamp(Math.round(targetSize * 10) / 10, 6, 64);
      setPreferences((p) => ({ ...p, autoBalloonSize: clamped }));
      commitSnapshot((state) => {
        const nextDefaults = scaleLinkedStyle(state.defaults, state.defaults, 'size', clamped, {
          size: true,
          textSize: true,
          borderWidth: true,
        });
        const nextItems = state.items.map((a) => ({
          ...a,
          ...scaleLinkedStyle(a, a, 'size', clamped, {
            size: true,
            textSize: true,
            borderWidth: true,
          }),
        }));
        return { defaults: nextDefaults, items: nextItems };
      });
    },
    [commitSnapshot, setPreferences],
  );

  const applyCurrentStyleToAll = useCallback(() => {
    const base = activeStyle;
    commitSnapshot((state) => ({
      defaults: { ...base },
      items: state.items.map((a) => ({
        ...a,
        size: base.size,
        textSize: base.textSize,
        borderWidth: base.borderWidth,
        borderColor: base.borderColor,
        fillColor: base.fillColor,
        textColor: base.textColor,
      })),
    }));
    setPreferences((p) => ({ ...p, autoBalloonSize: base.size }));
    notify(`已将当前样式（圆圈 ${base.size} pt）应用到全部 ${markers.length} 个标注`);
  }, [activeStyle, commitSnapshot, markers.length, notify, setPreferences]);

  const handleSimplifiedPaletteChange = useCallback(
    (simplifiedPalette: boolean) =>
      setPreferences((current) => ({ ...current, simplifiedPalette })),
    [setPreferences],
  );

  const handleInspectorNumber = useCallback(
    (number: number) =>
      commit((items) => items.map((a) => (selected.has(a.id) ? { ...a, number } : a))),
    [commit, selected],
  );

  const handleInspectorReset = useCallback(() => {
    commitSnapshot((state) => ({
      defaults: DEFAULT_STYLE,
      items: selected.size
        ? state.items.map((a) => (selected.has(a.id) ? { ...a, ...DEFAULT_STYLE } : a))
        : state.items,
    }));
  }, [commitSnapshot, selected]);

  const handleSidebarStartRegionOcr = useCallback(
    (markerId: string) => {
      void startRegionOcr(markerId);
    },
    [startRegionOcr],
  );

  const handleSidebarJump = useCallback((page: number) => {
    viewer.current?.jump(page);
  }, []);

  const handleSidebarFocusMarker = useCallback((marker: Marker) => {
    const target = marker.dimension?.bbox;
    const fx = target ? (marker.x + target.x + target.width / 2) / 2 : marker.x;
    const fy = target ? (marker.y + target.y + target.height / 2) / 2 : marker.y;
    viewer.current?.focusPoint(marker.page, fx, fy, { center: true, animate: true });
  }, []);

  const handleSidebarRecognizeExisting = useCallback(() => {
    void runAutoRecognize('bind-existing');
  }, [runAutoRecognize]);

  const handleViewerOcrRegionSelect = useCallback(
    (page: number, rect: Rect) => {
      void handleOcrRegionSelect(page, rect);
    },
    [handleOcrRegionSelect],
  );

  const dialogContextValue = useMemo(
    () => ({ active, hostOverlayOpen }),
    [active, hostOverlayOpen],
  );

  const inspector = (
    <Inspector
      simplifiedPalette={preferences.simplifiedPalette}
      onSimplifiedPaletteChange={handleSimplifiedPaletteChange}
      placement={inspectorPlacement}
      onPlacementChange={setInspectorPlacement}
      style={activeStyle}
      selected={selectedMarkers}
      next={nextNumber}
      linkedFields={linkedFields}
      onLinkedFieldsChange={setLinkedFields}
      onNext={setNextNumber}
      onChange={changeStyle}
      onNumber={handleInspectorNumber}
      onReset={handleInspectorReset}
      totalMarkersCount={markers.length}
      onApplyStyleToAll={applyCurrentStyleToAll}
      disabled={!session || busy}
    />
  );

  const saveStatus =
    saveState === 'saving'
      ? '正在保存本机草稿'
      : saveState === 'unavailable'
        ? '自动保存不可用，请及时导出 PDF'
        : '已自动保存至本机草稿';

  return (
    <FolioDialogContext.Provider value={dialogContextValue}>
    <div
      ref={rootRef}
      data-folio-theme={theme}
      className={`folio-workbench app ${!session ? 'has-home' : ''} ${sidebarOpen ? '' : 'sidebar-collapsed'} inspector-open ${inspectorPlacement === 'toolbar' ? 'properties-toolbar' : ''} ${preferences.showToolWindowNames ? 'show-tool-window-names' : 'hide-tool-window-names'}`}
      onDragEnter={(e) => {
        e.preventDefault();
        if (e.dataTransfer.types.includes('Files')) {
          dragDepth.current++;
          setDraggingFile(true);
        }
      }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={(e) => {
        e.preventDefault();
        dragDepth.current--;
        if (dragDepth.current <= 0) setDraggingFile(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        dragDepth.current = 0;
        setDraggingFile(false);
        if (
          !busy &&
          !hostOverlayOpen &&
          !document.querySelector('.folio-workbench [role="dialog"]') &&
          e.dataTransfer.files[0]
        )
          requestOpenFile(e.dataTransfer.files[0]);
      }}
    >
      <input
        ref={input}
        type="file"
        accept="application/pdf,.pdf"
        hidden
        aria-label="选择 PDF 文件"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) requestOpenFile(file);
        }}
      />
      <nav className="command-bar" aria-label="标注工具" hidden={!session}>
        <div className="command-primary-row">
        <div className="command-left">
          <button
            className="icon-btn sidebar-toggle"
            title={sidebarOpen ? '收起页面导航' : '展开页面导航'}
            aria-label="切换页面导航"
            aria-expanded={sidebarOpen}
            aria-controls="folio-page-navigation"
            onClick={() => setSidebarOpen((v) => !v)}
          >
            {sidebarOpen ? <PanelLeftClose size={17} /> : <PanelLeftOpen size={17} />}
          </button>
          <div className="tool-group">
            {(
              [
                ['select', MousePointer2, '选择', 'V'],
                ['marker', CirclePlus, '添加序号', 'N'],
                ['hand', Hand, '平移', 'H'],
              ] as const
            ).map(([key, Icon, text, shortcut]) => (
              <button
                key={key}
                className={tool === key ? 'active' : ''}
                data-state={key}
                aria-pressed={tool === key}
                aria-label={text}
                onClick={() => setTool(key)}
                disabled={!session || busy}
                title={`${text} (${shortcut})`}
              >
                <Icon size={16} />
                <span className="tool-window-name">{text}</span>
                <kbd>{shortcut}</kbd>
              </button>
            ))}
          </div>
          <span className="toolbar-divider" />
          <button
            className="icon-btn"
            aria-label="撤销"
            title="撤销 Ctrl / ⌘ Z"
            disabled={!history.past.length || busy}
            onClick={undo}
          >
            <Undo2 size={17} />
          </button>
          <button
            className="icon-btn"
            aria-label="重做"
            title="重做 Ctrl / ⌘ Shift Z"
            disabled={!history.future.length || busy}
            onClick={redo}
          >
            <Redo2 size={17} />
          </button>
          <span className="toolbar-divider" />
          <div className="recognize-menu" ref={recognizeMenuRef}>
            <button
              type="button"
              className={`toolbar-action-btn ${recognizing ? 'is-busy' : ''}`}
              aria-haspopup="menu"
              aria-expanded={recognizeMenuOpen}
              disabled={!session || busy || recognizing}
              title="本地矢量解析与 RapidOCR (PP-OCRv4) 识别"
              onClick={() => {
                setKeyMenuOpen(false);
                setRecognizeMenuOpen((v) => !v);
              }}
            >
              <Sparkles size={15} />
              <span>{recognizing ? '识别中…' : '自动识别'}</span>
              <ChevronDown size={11} />
            </button>
            {recognizeMenuOpen && (
              <div className="recognize-popover" role="menu" aria-label="尺寸识别模式">
                <div className="recognize-size-bar">
                  <span className="recognize-size-label">自动打标圆圈</span>
                  <div className="recognize-size-stepper">
                    <button
                      type="button"
                      aria-label="减小自动打标圆圈大小"
                      onClick={() =>
                        setPreferences((p) => ({
                          ...p,
                          autoBalloonSize: clamp(Math.round((p.autoBalloonSize - 1) * 10) / 10, 6, 64),
                        }))
                      }
                    >
                      −
                    </button>
                    <input
                      type="number"
                      min="6"
                      max="64"
                      step="1"
                      aria-label="自动打标圆圈大小"
                      value={preferences.autoBalloonSize}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v >= 6 && v <= 64) {
                          setPreferences((p) => ({ ...p, autoBalloonSize: Math.round(v * 10) / 10 }));
                        }
                      }}
                    />
                    <span className="recognize-size-unit">pt</span>
                    <button
                      type="button"
                      aria-label="增大自动打标圆圈大小"
                      onClick={() =>
                        setPreferences((p) => ({
                          ...p,
                          autoBalloonSize: clamp(Math.round((p.autoBalloonSize + 1) * 10) / 10, 6, 64),
                        }))
                      }
                    >
                      +
                    </button>
                  </div>
                  {markers.length > 0 && (
                    <button
                      type="button"
                      className="recognize-size-apply"
                      title="立刻将此圆圈大小等比应用到当前全部标注"
                      onClick={() => {
                        resizeAllMarkersToSize(preferences.autoBalloonSize);
                        notify(`已将全部 ${markers.length} 个标注圆圈调整为 ${preferences.autoBalloonSize} pt`);
                      }}
                    >
                      调全部
                    </button>
                  )}
                </div>
                <div className="recognize-popover-divider" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void runAutoRecognize('auto-current')}
                >
                  <strong>全自动打序号并识别（当前页）</strong>
                  <small>超精准解析矢量字体与矢量 ± 符号，扫描/转曲页自动切换 RapidOCR</small>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void runAutoRecognize('auto-all')}
                >
                  <strong>全自动打序号并识别（全部 {session?.pages.length ?? 0} 页）</strong>
                  <small>扫描整份图纸所有页，无重叠布点并展示捕获框与引导线</small>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void runAutoRecognize('bind-existing')}
                >
                  <strong>为已有序号识别尺寸（一对一补识）</strong>
                  <small>保留现有序号位置，严格一对一绑定图纸尺寸，杜绝共用</small>
                </button>
                {markers.length > 1 && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setRecognizeMenuOpen(false);
                      renumberAllMarkers();
                    }}
                  >
                    <strong>按从上到下、从左到右重排序号</strong>
                    <small>按图纸视觉行从上到下、行内从左到右重新整理为 1..{markers.length}</small>
                  </button>
                )}
                <div className="recognize-popover-divider" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void startRegionOcr()}
                >
                  <strong>框选区域 RapidOCR 识别</strong>
                  <small>手动拉框截取局部，本地 ONNX 模型精准补录特殊/漏识尺寸</small>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void runAutoRecognize('ocr-full-current')}
                >
                  <strong>强制整页 RapidOCR 识别（当前页）</strong>
                  <small>针对扫描图、纯图片或文字转曲图纸执行高 DPI 分块 OCR</small>
                </button>
                <div className="recognize-popover-divider" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void openOcrModelManager()}
                >
                  <strong>
                    管理 / 下载 OCR 模型
                    {resolveReadyOcrModel(ocrModels, preferences.activeOcrModelId)
                      ? '（已就绪）'
                      : '（未下载）'}
                  </strong>
                  <small>查看可用离线模型、按需下载或清理本机模型缓存</small>
                </button>
              </div>
            )}
          </div>
          <div className="recognize-menu" ref={keyMenuRef}>
            <button
              type="button"
              className={`toolbar-action-btn key-recognize-btn ${keyMenuOpen ? 'active' : ''} ${recognizing ? 'is-busy' : ''}`}
              aria-haspopup="menu"
              aria-expanded={keyMenuOpen}
              disabled={!session || busy || recognizing}
              title="重点尺寸识别版：仅识别带【3】/[N]、▽ (SC)、▼ (CC) 重点符号的尺寸"
              onClick={() => {
                setRecognizeMenuOpen(false);
                setKeyMenuOpen((v) => !v);
              }}
            >
              <Target size={15} />
              <span>重点尺寸版</span>
              <ChevronDown size={11} />
            </button>
            {keyMenuOpen && (
              <div className="recognize-popover key-recognize-popover" role="menu" aria-label="重点尺寸识别版">
                <div className="key-popover-header">
                  <strong>重点尺寸识别版</strong>
                  <small>自动筛选带重点特性符号的尺寸（支持文本、矢量及 OCR）</small>
                </div>
                <div className="key-symbol-filter-bar" role="group" aria-label="重点尺寸符号开关">
                  {KEY_CHARACTERISTIC_SYMBOLS.map((sym) => {
                    const checked = preferences.keySymbolFilter[sym.kind];
                    return (
                      <button
                        key={sym.kind}
                        type="button"
                        role="menuitemcheckbox"
                        aria-checked={checked}
                        className={`key-symbol-chip kind-${sym.kind} ${checked ? 'active' : ''}`}
                        title={sym.description}
                        onClick={() => toggleKeySymbolFilter(sym.kind)}
                      >
                        <span className="key-symbol-chip-glyph">{sym.glyph}</span>
                        <span>{sym.kind === 'bracket' ? '编号' : sym.kind === 'sc' ? 'SC' : 'CC'}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="recognize-popover-divider" />
                <button
                  type="button"
                  role="menuitem"
                  className="key-primary-menuitem"
                  onClick={() => void runAutoRecognize('key-current')}
                >
                  <strong>识别当前页重点尺寸（第 {currentPage} 页）</strong>
                  <small>仅对带已选重点符号（【3】/▽/▼）的尺寸自动编号并打标</small>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void runAutoRecognize('key-all')}
                >
                  <strong>识别全部 {session?.pages.length ?? 0} 页重点尺寸</strong>
                  <small>跨所有页面提取重点尺寸，自动过滤标题栏、变更记录与技术要求</small>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void runAutoRecognize('key-ocr-current')}
                >
                  <strong>强制 RapidOCR 识别重点尺寸（当前页）</strong>
                  <small>针对扫描图或文字转曲图纸，结合图形特征精准校验 ▽ / ▼ 与【N】</small>
                </button>
                {markers.length > 0 && (
                  <>
                    <div className="recognize-popover-divider" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={filterExistingMarkersToKey}
                    >
                      <strong className="key-filter-menuitem-title">
                        <Filter size={12} />
                        从当前标注中仅保留重点尺寸（
                        {
                          markers.filter((m) =>
                            matchesKeySymbolFilter(m.dimension, preferences.keySymbolFilter),
                          ).length
                        }{' '}
                        / {markers.length}）
                      </strong>
                      <small>移除普通尺寸并顺延重排 1..N，支持 Ctrl/⌘ Z 一键撤销恢复</small>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            className={`toolbar-action-btn ${tool === 'ocr-region' ? 'active' : ''}`}
            aria-pressed={tool === 'ocr-region'}
            disabled={!session || busy || recognizing}
            title="框选图纸局部区域进行本地 RapidOCR 识别（未下载模型时将提示选择下载）"
            onClick={() => {
              if (tool === 'ocr-region') exitMarkerMode();
              else void startRegionOcr();
            }}
          >
            <ScanSearch size={15} />
            <span>框选 OCR</span>
          </button>
          <span className="toolbar-divider" />
          <div className="view-mode-switch" role="group" aria-label="视图切换">
            <button
              type="button"
              className={preferences.viewMode === 'original' ? 'active' : ''}
              aria-pressed={preferences.viewMode === 'original'}
              disabled={!session}
              onClick={() => setPreferences((p) => ({ ...p, viewMode: 'original' }))}
            >
              原图
            </button>
            <button
              type="button"
              className={preferences.viewMode === 'balloon' ? 'active' : ''}
              aria-pressed={preferences.viewMode === 'balloon'}
              disabled={!session}
              onClick={() => setPreferences((p) => ({ ...p, viewMode: 'balloon' }))}
            >
              气泡图
            </button>
          </div>
          {preferences.viewMode === 'balloon' && (
            <>
              <div className="layer-toggle-group" role="group" aria-label="叠加图层开关">
                <label className={`layer-toggle-pill ${preferences.showBalloons ? 'checked' : ''}`}>
                  <input
                    type="checkbox"
                    checked={preferences.showBalloons}
                    onChange={(e) =>
                      setPreferences((p) => ({ ...p, showBalloons: e.target.checked }))
                    }
                  />
                  <span>气泡</span>
                </label>
                <label
                  className={`layer-toggle-pill ${preferences.showDimensionLabels ? 'checked' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={preferences.showDimensionLabels}
                    onChange={(e) =>
                      setPreferences((p) => ({ ...p, showDimensionLabels: e.target.checked }))
                    }
                  />
                  <span>尺寸</span>
                </label>
                <label
                  className={`layer-toggle-pill ${preferences.showDimensionHighlights ? 'checked' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={preferences.showDimensionHighlights}
                    onChange={(e) =>
                      setPreferences((p) => ({ ...p, showDimensionHighlights: e.target.checked }))
                    }
                  />
                  <span>捕获框</span>
                </label>
              </div>
              <div className="leader-line-switch" role="group" aria-label="引导线显示切换">
                <button
                  type="button"
                  className={preferences.showLeaderLines ? 'active' : ''}
                  aria-pressed={preferences.showLeaderLines}
                  title="显示引导线（连接气泡与标注）"
                  aria-label="显示引导线"
                  onClick={() => setPreferences((p) => ({ ...p, showLeaderLines: true }))}
                >
                  <Link2 size={13} />
                </button>
                <button
                  type="button"
                  className={!preferences.showLeaderLines ? 'active' : ''}
                  aria-pressed={!preferences.showLeaderLines}
                  title="隐藏引导线"
                  aria-label="隐藏引导线"
                  onClick={() => setPreferences((p) => ({ ...p, showLeaderLines: false }))}
                >
                  <Ban size={13} />
                </button>
              </div>
            </>
          )}
          {selected.size > 0 && (
            <span className="selection-summary">{`已选 ${selected.size} 个`}</span>
          )}
        </div>
        <div className="command-right">
          <button
            className="icon-btn"
            aria-label="返回图纸首页"
            title="返回图纸首页，保留本机草稿"
            disabled={busy}
            onClick={() => void returnHome()}
          >
            <House size={17} />
          </button>
          <button
            className="workspace-recent-search"
            aria-label="搜索最近工作"
            aria-haspopup="dialog"
            aria-expanded={recentPickerOpen}
            aria-keyshortcuts="Meta+P Control+P"
            title="搜索与切换最近工作（⌘ / Ctrl P）"
            disabled={busy}
            onClick={() => setRecentPickerOpen(true)}
          >
            <Search size={15} />
            <span>搜索最近工作</span>
            <kbd>{/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ P' : 'Ctrl P'}</kbd>
          </button>
          <button
            className="icon-btn fullscreen-toggle"
            aria-label={immersive ? '退出沉浸画布' : '沉浸画布'}
            title={immersive ? '退出沉浸画布' : '沉浸画布（隐藏主导航栏）'}
            aria-pressed={immersive}
            onClick={onToggleImmersive}
          >
            {immersive ? <Minimize size={17} /> : <Maximize size={17} />}
          </button>
          <ExportMenu
            disabled={!session || busy}
            onPdf={() => void runExport()}
            editablePdf={preferences.editablePdf}
            onEditablePdfChange={(editablePdf) => setPreferences((p) => ({ ...p, editablePdf }))}
            onImages={() => setExportDialog(true)}
            onExcel={() => setExcelExportDialog(true)}
          />
          <button
            className="icon-btn"
            aria-label="工作台设置"
            title="工作台设置"
            onClick={() => {
              setSettingsPage('general');
              setSettings(true);
            }}
          >
            <Settings size={17} />
          </button>
        </div>
        </div>
        <span
          className={`draft-state workspace-save-state ${saveState === 'unavailable' ? 'has-warning' : ''}`}
          role="status"
          aria-label={saveStatus}
          title={saveStatus}
        >
          {saveState === 'saving' ? (
            <span className="spinner small" />
          ) : saveState === 'unavailable' ? (
            <AlertTriangle size={12} />
          ) : (
            <span className="status-dot" />
          )}
          <span className="save-state-label">{saveStatus}</span>
        </span>
        {inspectorPlacement === 'toolbar' && inspector}
      </nav>
      <main className="workbench">
        {!initializing && (
          <RecentDocuments
            active={active}
            hostOverlayOpen={hostOverlayOpen}
            home={!session}
            pickerOpen={recentPickerOpen}
            onPickerOpenChange={setRecentPickerOpen}
            protectedId={session?.draftId}
            activeId={lastDraftId}
            revision={libraryRevision}
            busy={busy}
            onOpen={(id) => void openSavedDraft(id)}
            onDeleted={(id) => {
              notify('草稿已删除，原始 PDF 文件不受影响');
              if (id === lastDraftId) {
                setLastDraftId(undefined);
                rememberTabWorkspace({ screen: 'home' });
              }
            }}
          />
        )}
        {session && (
          <div
            ref={navShellRef}
            id="folio-page-navigation"
            className={`page-navigation-shell ${sidebarTab === 'markers' ? 'is-markers-shell' : ''}`}
            aria-hidden={!sidebarOpen}
          >
            <Sidebar
              open={sidebarOpen}
              session={session}
              markers={displayMarkers}
              selected={selected}
              onSelect={setSelected}
              hoveredMarkerId={hoveredMarkerId}
              onHoverMarker={setHoveredMarkerId}
              poppingMarkerIds={revealState?.poppingIds}
              onEditMarker={editMarker}
              onStartRegionOcr={handleSidebarStartRegionOcr}
              ocrTargetMarkerId={ocrTargetMarkerId}
              tab={sidebarTab}
              onTab={setSidebarTab}
              currentPage={currentPage}
              onJump={handleSidebarJump}
              onFocusMarker={handleSidebarFocusMarker}
              standards={preferences.toleranceStandards}
              activeStandard={activeStandard}
              onSelectStandard={applyActiveToleranceStandard}
              onRenumberAll={renumberAllMarkers}
              onRecognizeExisting={handleSidebarRecognizeExisting}
              recognizing={recognizing}
            />
          </div>
        )}
        <section className="document-workspace" aria-label="PDF 画布">
          {!loadingDocument && (
            <div className="toast-region" aria-label="操作通知">
              {notifications.map((notification) => (
                <Toast
                  key={notification.id}
                  notification={notification}
                  onDismiss={dismissNotification}
                />
              ))}
            </div>
          )}
          {session ? (
            <Viewer
              ref={viewer}
              active={active}
              hostOverlayOpen={hostOverlayOpen}
              disabled={busy}
              session={session}
              markers={displayMarkers}
              selected={selected}
              hoveredMarkerId={hoveredMarkerId}
              onHoverMarker={setHoveredMarkerId}
              viewMode={preferences.viewMode}
              showBalloons={preferences.showBalloons}
              showDimensionLabels={preferences.showDimensionLabels}
              showCaptureBoxes={preferences.showDimensionHighlights}
              showLeaderLines={preferences.showLeaderLines}
              poppingMarkerIds={revealState?.poppingIds}
              activeStandard={activeStandard}
              snapPreview={snapPreview}
              onMarkerPointerMove={handleMarkerPointerMove}
              onOcrRegionSelect={handleViewerOcrRegionSelect}
              tool={tool}
              style={defaults}
              nextNumber={nextNumber}
              scale={scale}
              wheelZoom={wheelZoom}
              wheelResize={wheelResize}
              onResize={resizeMarkers}
              onResizeHover={setResizeHovered}
              onScale={setScale}
              onPage={setCurrentPage}
              onSelect={setSelected}
              onAdd={addMarker}
              onExitMarkerMode={exitMarkerMode}
              onCommit={commit}
              onDelete={deleteMarkers}
              onEdit={editMarker}
              onFirstPaint={firstPaint}
              zoomMode={zoomMode}
              pageSpacing={preferences.pageSpacing}
              onZoomMode={setZoomMode}
              initialView={initialView}
              onViewChange={changeView}
            />
          ) : (
            <div className="empty-workspace">
              <div className="empty-eyebrow">
                <span />
                QI / QC ENGINEERING DRAWING
              </div>
              <div className="paper-illustration" aria-hidden="true">
                <div className="illus-paper back" />
                <div className="illus-paper front">
                  <span className="illus-heading" />
                  <div className="illus-lines">
                    <i />
                    <i />
                    <i />
                  </div>
                  <div className="illus-part">
                    <i />
                    <i />
                    <i />
                    <i />
                  </div>
                  <span className="illus-dimension" />
                  <span className="illus-marker one">1</span>
                  <span className="illus-marker two">2</span>
                  <span className="illus-block" />
                </div>
                <div className="illus-check">
                  <CircleCheck size={18} />
                </div>
              </div>
              <h1>图纸标注，清晰有序。</h1>
              <p>
                打开工程图纸 PDF，快速添加尺寸气泡序号。
                <br />
                多页浏览、精细调整，支持矢量 PDF 与高清分块导出。
              </p>
              <button
                className="primary-button empty-open"
                onClick={() => void triggerPickPdf()}
                disabled={busy}
              >
                <FileUp size={17} />
                选择 PDF 文件
                <ArrowUpRight size={16} />
              </button>
              <span className="empty-drop">也可以将 PDF 图纸直接拖放到这里</span>
              <div className="empty-features">
                <span>
                  <ShieldCheck size={14} />
                  本机离线处理
                </span>
                <span>
                  <CirclePlus size={14} />
                  矢量气泡标注
                </span>
                <span>
                  <FileText size={14} />
                  支持二次编辑
                </span>
              </div>
            </div>
          )}
          {session && (
            <div className="canvas-controls">
              <div className="page-control">
                <button
                  className="icon-btn"
                  aria-label="上一页"
                  disabled={currentPage <= 1}
                  onClick={() => viewer.current?.jump(currentPage - 1)}
                >
                  <ChevronLeft size={15} />
                </button>
                <label>
                  <input
                    aria-label="当前页码"
                    type="number"
                    min="1"
                    max={session.pages.length}
                    value={currentPage}
                    onChange={(e) => {
                      if (
                        e.target.valueAsNumber >= 1 &&
                        e.target.valueAsNumber <= session.pages.length
                      )
                        viewer.current?.jump(e.target.valueAsNumber);
                    }}
                  />
                  <span>/ {session.pages.length}</span>
                </label>
                <button
                  className="icon-btn"
                  aria-label="下一页"
                  disabled={currentPage >= session.pages.length}
                  onClick={() => viewer.current?.jump(currentPage + 1)}
                >
                  <ChevronRight size={15} />
                </button>
              </div>
              <span className="toolbar-divider" />
              <button
                className="icon-btn"
                aria-label="缩小"
                onClick={() => viewer.current?.zoom(1 / 1.2)}
              >
                <Minus size={16} />
              </button>
              <select
                aria-label="缩放比例"
                value={Math.round(scale * 100)}
                onChange={(e) => viewer.current?.setZoom(Number(e.target.value) / 100)}
              >
                {[
                  ...new Set([
                    10,
                    25,
                    50,
                    75,
                    100,
                    150,
                    200,
                    300,
                    400,
                    600,
                    800,
                    1600,
                    3200,
                    Math.round(scale * 100),
                  ]),
                ]
                  .sort((a, b) => a - b)
                  .map((v) => (
                    <option key={v} value={v}>
                      {v}%
                    </option>
                  ))}
              </select>
              <button
                className="icon-btn"
                aria-label="放大"
                onClick={() => viewer.current?.zoom(1.2)}
              >
                <Plus size={16} />
              </button>
              <span className="toolbar-divider" />
              <button
                className="fit-button"
                onClick={() => viewer.current?.fit()}
                title="适应宽度 Ctrl / ⌘ 0"
              >
                <ScanLine size={15} />
                <span>适应宽度</span>
              </button>
            </div>
          )}
          {resourceErrors.length > 0 && (
            <div className="resource-warning" role="alert">
              <AlertTriangle size={16} />
              <span>字体或解码资源未完整加载，当前页面可能缺失内容。</span>
              <button onClick={retryResources} disabled={busy}>
                <RotateCw size={12} />
                重新加载资源
              </button>
              <button
                onClick={() => {
                  setSettingsPage('resources');
                  setSettings(true);
                }}
              >
                详情
              </button>
            </div>
          )}
          {revealState && session && (
            <div className="reveal-progress-banner" role="status">
              <Sparkles size={14} />
              <span>
                正在依次呈现标注 {revealState.current} / {revealState.total}
              </span>
              <button type="button" onClick={() => stopRevealAnimation(true)}>
                立即显示全部
              </button>
            </div>
          )}
          {tool === 'ocr-region' && session && !revealState && (
            <div className="ocr-mode-banner" role="status">
              <ScanSearch size={14} />
              <span>
                {ocrTargetMarkerId
                  ? `框选 RapidOCR 模式：拖动框选序号 #${markers.find((m) => m.id === ocrTargetMarkerId)?.number ?? ''} 对应的尺寸区域`
                  : '框选 RapidOCR 模式：拖动框选图纸上的尺寸区域（右键或 Esc 退出）'}
              </span>
              <button type="button" onClick={exitMarkerMode}>
                退出
              </button>
            </div>
          )}
          {(job?.kind === 'export' || job?.kind === 'ocr') && (
            <div className="job-banner" role="status">
              <span className="spinner" />
              <div>
                <strong>{job.label}</strong>
                <div className="progress-track">
                  <span style={{ width: `${Math.max(3, job.progress)}%` }} />
                </div>
              </div>
              <button className="icon-btn" aria-label="取消当前操作" onClick={cancelJob}>
                <X size={16} />
              </button>
            </div>
          )}
        </section>
        {session && inspectorPlacement === 'sidebar' && inspector}
      </main>
      {session && (
        <footer className="status-bar">
          <div className="status-left">
            <button
              className="footer-open"
              onClick={() => void triggerPickPdf()}
              disabled={busy}
              title="打开 PDF（⌘ / Ctrl O）"
            >
              <FileUp size={13} />
              <span>打开 PDF</span>
            </button>
            <span className="status-separator" />
            <div className="document-name">
              <Filename value={session ? `${session.name}.pdf` : '未打开文档'} />
            </div>
          </div>
          <div className="status-right">
            {session && (
              <span className="document-page-count">
                第 {currentPage} / {session.pages.length} 页
              </span>
            )}
            <span className="status-marker-count">{markers.length} 个标注</span>
            <span className="status-separator" />
            <button
              onClick={() => setWheelZoom((v) => !v)}
              title={
                resizeHovered
                  ? '鼠标移开序号后恢复文档滚轮行为；W 切换文档滚轮模式'
                  : '切换滚轮行为（W）'
              }
              aria-keyshortcuts="W"
            >
              {resizeHovered && session && wheelResize
                ? (() => {
                    const wheelLinked =
                      linkedFields.size && isLinkActive(linkedFields)
                        ? [
                            '圆圈',
                            ...(linkedFields.textSize ? ['文字'] : []),
                            ...(linkedFields.borderWidth ? ['边框'] : []),
                          ].join('/')
                        : '仅圆圈';
                    return `滚轮微调 0.1pt · ${wheelLinked}`;
                  })()
                : `滚轮${wheelZoom ? '缩放' : '翻页'}`}
              <kbd className="wheel-key">W</kbd>
              <ChevronDown size={11} />
            </button>
            <span className="status-separator" />
            <button
              className="footer-settings"
              title="快捷键与设置"
              aria-label="快捷键与设置"
              onClick={() => {
                setSettingsPage('shortcuts');
                setSettings(true);
              }}
            >
              <Keyboard size={13} />
              <span>快捷键与设置</span>
            </button>
            <span className="status-separator" />
            <span className="desktop-offline-badge" title="所有 PDF 解析、中文字体映射和导出引擎均已内置于本机">
              <CheckCircle2 size={12} />
              <span>离线引擎就绪</span>
            </span>
          </div>
        </footer>
      )}
      {loadingDocument && (
        <LoadingScreen
          label={
            job?.kind === 'open'
              ? job.label
              : initializing
                ? '正在恢复工作台…'
                : '正在绘制页面'
          }
          progress={job?.kind === 'open' ? job.progress : undefined}
          onCancel={job?.kind === 'open' || pendingPaint ? cancelJob : undefined}
        />
      )}
      {!session && !initializing && (
        <div className="home-local">
          <HardDrive size={13} aria-hidden="true" />
          内置离线 PDF.js {pdfPackage.version} · 文件仅存本机
        </div>
      )}
      {exportDialog && session && (
        <ExportDialog
          markers={markers}
          session={session}
          currentPage={currentPage}
          standards={preferences.toleranceStandards}
          activeStandardId={activeStandard.id}
          onClose={() => setExportDialog(false)}
          initialPreferences={preferences.imageExport}
          onPreferencesChange={changeExportPreferences}
          onExport={(options) => void runExport(options)}
        />
      )}
      {excelExportDialog && session && (
        <ExcelExportDialog
          session={session}
          markers={markers}
          standards={preferences.toleranceStandards}
          activeStandardId={activeStandard.id}
          initialImagePreferences={preferences.imageExport}
          onImagePreferencesChange={changeExportPreferences}
          onUpdateMarkerDimension={updateMarkerDimension}
          onExport={(options) => void runExcelExport(options)}
          onClose={() => setExcelExportDialog(false)}
        />
      )}
      {editing && (
        <Dialog title="编辑序号与尺寸公差" className="edit-marker-dialog" onClose={() => setEditing(null)}>
          <div className="edit-marker-grid">
            <div className="edit-marker-field">
              <label className="dialog-label" htmlFor="edit-number">
                气泡序号
              </label>
              <input
                id="edit-number"
                type="number"
                min="0"
                max="999999"
                value={editValue}
                onChange={(e) => setEditValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') confirmNumber();
                }}
              />
            </div>
            <div className="edit-marker-field">
              <label className="dialog-label" htmlFor="edit-source-kind">
                公差规则
              </label>
              <select
                id="edit-source-kind"
                value={editSourceKind}
                onChange={(e) => {
                  const nextKind = e.target.value as DimensionSourceKind;
                  setEditSourceKind(nextKind);
                  const nom = Number(editNominal);
                  if (nextKind === 'gdt' && editNominal.trim() !== '' && Number.isFinite(nom)) {
                    setEditTolPlus('0');
                    setEditTolMinus(String(Math.abs(nom)));
                  } else if (nextKind === 'standard' && editNominal.trim() !== '' && Number.isFinite(nom)) {
                    const looked = lookupTolerance(nom, activeStandard);
                    if (looked) {
                      setEditTolPlus(String(looked.tolPlus));
                      setEditTolMinus(String(looked.tolMinus));
                    }
                  }
                }}
              >
                <option value="standard">普通尺寸（按未注公差约定）</option>
                <option value="explicit">普通尺寸（自带公差）</option>
                <option value="gdt">特殊符号（形位公差 +0 / -本身）</option>
                <option value="manual">手动覆写</option>
              </select>
            </div>
          </div>
          {editSourceKind === 'gdt' ? (
            <div className="edit-symbol-section">
              <div className="edit-symbol-section-head">
                <span className="dialog-label">特殊符号（14 项几何公差）</span>
                <span className="edit-symbol-selected-name">
                  {SPECIAL_TOLERANCE_SYMBOLS.find((s) => s.symbol === editGdtSymbol)?.name ?? '平面度'}
                </span>
              </div>
              <div className="edit-symbol-picker" role="radiogroup" aria-label="选择特殊公差符号">
                {SPECIAL_TOLERANCE_SYMBOLS.map((item) => {
                  const chosen = editGdtSymbol === item.symbol;
                  return (
                    <button
                      key={item.symbol}
                      type="button"
                      role="radio"
                      aria-checked={chosen}
                      className={`edit-symbol-btn ${chosen ? 'active' : ''}`}
                      title={`${item.name}（${item.category} · ${item.featureType} · 基准：${item.datumRequirement}）`}
                      onClick={() => setEditGdtSymbol(item.symbol)}
                    >
                      <GdtSymbolIcon symbol={item.symbol} size={14} />
                      <span>{item.name}</span>
                    </button>
                  );
                })}
              </div>
              <div className="edit-gdt-extras">
                <label className="edit-gdt-zone-toggle">
                  <input
                    type="checkbox"
                    checked={editGdtDiameterZone}
                    onChange={(e) => setEditGdtDiameterZone(e.target.checked)}
                  />
                  <span>Ø 圆柱公差带</span>
                </label>
                <div className="edit-gdt-datum-field">
                  <label htmlFor="edit-gdt-datum">基准</label>
                  <input
                    id="edit-gdt-datum"
                    type="text"
                    placeholder="如 A 或 A|B"
                    value={editGdtDatum}
                    onChange={(e) => setEditGdtDatum(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') confirmNumber();
                    }}
                  />
                </div>
              </div>
            </div>
          ) : (
            <div className="edit-feature-prefix-row">
              <span className="dialog-label">普通尺寸符号</span>
              <div className="edit-feature-prefix-group" role="radiogroup" aria-label="普通尺寸前缀符号">
                {(
                  [
                    ['', '无前缀'],
                    ['Ø', 'Ø 直径'],
                    ['R', 'R 半径'],
                    ...(editFeatureSymbol === 'SØ' ? ([['SØ', 'SØ 球径']] as const) : []),
                    ...(editFeatureSymbol === 'SR' ? ([['SR', 'SR 球半径']] as const) : []),
                  ] as ReadonlyArray<readonly [DimensionFeatureSymbol | '', string]>
                ).map(([code, label]) => (
                  <button
                    key={code || 'none'}
                    type="button"
                    role="radio"
                    aria-checked={editFeatureSymbol === code}
                    className={editFeatureSymbol === code ? 'active' : ''}
                    onClick={() => setEditFeatureSymbol(code)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="edit-feature-prefix-row edit-key-prefix-row">
            <span className="dialog-label">重点尺寸符号</span>
            <div className="edit-key-prefix-controls">
              <div className="edit-feature-prefix-group" role="radiogroup" aria-label="重点尺寸标记符号">
                {(
                  [
                    ['', '普通'],
                    ['【3】', '【3】'],
                    ['▽', '▽ SC'],
                    ['▼', '▼ CC'],
                  ] as const
                ).map(([tag, label]) => {
                  const isActive =
                    tag === ''
                      ? !editPrefixTag.trim()
                      : tag === '【3】'
                        ? classifyKeySymbolPrefix(editPrefixTag) === 'bracket'
                        : editPrefixTag.trim() === tag;
                  return (
                    <button
                      key={tag || 'normal'}
                      type="button"
                      role="radio"
                      aria-checked={isActive}
                      className={isActive ? 'active' : ''}
                      onClick={() => setEditPrefixTag(tag)}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <input
                type="text"
                className="edit-key-prefix-input"
                aria-label="自定义重点尺寸符号"
                placeholder="如 【3】/[1]"
                value={editPrefixTag}
                onChange={(e) => setEditPrefixTag(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') confirmNumber();
                }}
              />
            </div>
          </div>
          <div className="edit-marker-grid edit-marker-grid-3">
            <div className="edit-marker-field">
              <label className="dialog-label" htmlFor="edit-nominal">
                DIMENSION 尺寸
              </label>
              <input
                id="edit-nominal"
                type="number"
                step="any"
                placeholder="例如 14.35"
                value={editNominal}
                onChange={(e) => {
                  const raw = e.target.value;
                  setEditNominal(raw);
                  const v = Number(raw);
                  if (raw.trim() !== '' && Number.isFinite(v)) {
                    if (editSourceKind === 'gdt') {
                      setEditTolPlus('0');
                      setEditTolMinus(String(Math.abs(v)));
                    } else if (editSourceKind === 'standard') {
                      const looked = lookupTolerance(v, activeStandard);
                      if (looked) {
                        setEditTolPlus(String(looked.tolPlus));
                        setEditTolMinus(String(looked.tolMinus));
                      }
                    }
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') confirmNumber();
                }}
              />
            </div>
            <div className="edit-marker-field">
              <label className="dialog-label" htmlFor="edit-tol-plus">
                +Tol（上公差）
              </label>
              <input
                id="edit-tol-plus"
                type="number"
                step="any"
                placeholder="例如 0.2"
                value={editTolPlus}
                onChange={(e) => {
                  setEditTolPlus(e.target.value);
                  setEditSourceKind('manual');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') confirmNumber();
                }}
              />
            </div>
            <div className="edit-marker-field">
              <label className="dialog-label" htmlFor="edit-tol-minus">
                -Tol（下公差正值）
              </label>
              <input
                id="edit-tol-minus"
                type="number"
                step="any"
                placeholder="例如 0.2"
                value={editTolMinus}
                onChange={(e) => {
                  setEditTolMinus(e.target.value);
                  setEditSourceKind('manual');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') confirmNumber();
                }}
              />
            </div>
          </div>
          {editRawText && (
            <p className="edit-marker-raw">
              识别原文：<code>{editRawText}</code>
            </p>
          )}
          <div className="edit-marker-quick">
            <button
              type="button"
              className="settings-text-button"
              onClick={() => {
                const v = Number(editNominal);
                setEditSourceKind('gdt');
                if (editNominal.trim() !== '' && Number.isFinite(v)) {
                  setEditTolPlus('0');
                  setEditTolMinus(String(Math.abs(v)));
                }
              }}
            >
              归类为特殊符号 (0 / -本身)
            </button>
            <button
              type="button"
              className="settings-text-button"
              onClick={() => {
                setEditNominal('');
                setEditTolPlus('');
                setEditTolMinus('');
                setEditRawText('');
                setEditPrefixTag('');
                setEditGdtDatum('');
                setEditGdtDiameterZone(false);
                setEditFeatureSymbol('');
                setEditSourceKind('manual');
              }}
            >
              清空尺寸数据
            </button>
          </div>
          <div className="dialog-actions">
            <button onClick={() => setEditing(null)}>取消</button>
            <button className="primary-button" onClick={confirmNumber}>
              保存修改
            </button>
          </div>
        </Dialog>
      )}
      {password && (
        <Dialog
          title={password.incorrect ? '密码不正确，请重试' : '此 PDF 需要密码'}
          onClose={() => {
            password.resolve(null);
            setPassword(null);
          }}
        >
          <p className="dialog-description">输入文档的打开密码。密码不会保存到本机草稿。</p>
          <input
            type="password"
            aria-label="PDF 打开密码"
            value={passwordValue}
            onChange={(e) => setPasswordValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                password.resolve(passwordValue);
                setPassword(null);
              }
            }}
          />
          <div className="dialog-actions">
            <button
              onClick={() => {
                password.resolve(null);
                setPassword(null);
              }}
            >
              取消
            </button>
            <button
              className="primary-button"
              onClick={() => {
                password.resolve(passwordValue);
                setPassword(null);
              }}
            >
              打开文档
            </button>
          </div>
        </Dialog>
      )}
      {settings && (
        <Dialog
          title={confirmClearDrafts ? '清除本机草稿？' : '工作台设置'}
          className={confirmClearDrafts ? 'clear-draft-dialog' : 'workbench-settings'}
          initialFocus={confirmClearDrafts ? '[data-dialog-cancel]' : undefined}
          descriptionId={confirmClearDrafts ? 'clear-draft-description' : undefined}
          closeDisabled={clearingDrafts}
          onClose={() => {
            if (clearingDrafts) return;
            if (confirmClearDrafts) setConfirmClearDrafts(false);
            else setSettings(false);
          }}
        >
          {confirmClearDrafts ? (
            <>
              <div className="clear-draft-summary">
                <span className="clear-draft-icon">
                  <Trash2 size={23} />
                </span>
                <div>
                  <strong>删除本机保存的全部图纸草稿与标注</strong>
                  <p id="clear-draft-description">
                    全部本机草稿都会删除，当前文档也会关闭，且无法撤销。请先导出需要保留的内容。
                  </p>
                </div>
              </div>
              <div className="clear-draft-note">
                <AlertTriangle size={15} />
                <span>如需以后继续编辑，请开启“允许二次编辑”后保存 PDF。</span>
              </div>
              {clearDraftError && (
                <p className="clear-draft-error" role="alert">
                  {clearDraftError}
                </p>
              )}
              <div className="dialog-actions">
                <button
                  data-dialog-cancel
                  disabled={clearingDrafts}
                  onClick={() => setConfirmClearDrafts(false)}
                >
                  保留草稿
                </button>
                <button
                  className="danger-button"
                  disabled={busy || clearingDrafts}
                  onClick={() => void clearLocalDrafts()}
                >
                  {clearingDrafts ? '正在清除…' : '确认清除'}
                </button>
              </div>
            </>
          ) : (
            <div className="settings-layout">
              <aside className="settings-sidebar">
                <div className="settings-sidebar-heading">工作台设置</div>
                <nav className="settings-nav" aria-label="设置分类">
                  {(
                    [
                      ['general', '通用设置'],
                      ['tolerance', '公差约定'],
                      ['shortcuts', '快捷键'],
                      ['resources', '隐私与资源'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      aria-current={settingsPage === id ? 'page' : undefined}
                      onClick={() => setSettingsPage(id)}
                    >
                      {label}
                      {id === 'resources' && resourceErrors.length > 0 && (
                        <span className="settings-nav-warning" aria-label="资源加载异常">
                          <AlertTriangle size={13} />
                        </span>
                      )}
                    </button>
                  ))}
                </nav>
                <div className="settings-sidebar-footer">
                  <span>
                    <ShieldCheck size={14} />
                    文档仅在本机处理
                  </span>
                  <small>Folio 2.0 · PDF.js {pdfPackage.version}</small>
                </div>
              </aside>
              <div className="settings-content" key={settingsPage}>
                <header className="settings-page-heading">
                  <h3>
                    {settingsPage === 'general'
                      ? '通用设置'
                      : settingsPage === 'tolerance'
                        ? '公差约定与识别规则'
                        : settingsPage === 'shortcuts'
                          ? '快捷键'
                          : '隐私与资源'}
                  </h3>
                  <p>
                    {settingsPage === 'general'
                      ? '调整操作习惯，管理工作台与本机数据。'
                      : settingsPage === 'tolerance'
                        ? '管理默认与自定义未注公差约定，配置删除重排与形位公差规则。'
                        : settingsPage === 'shortcuts'
                          ? '让标注、导航和导出更顺手。'
                          : '了解文档的保存方式，管理本机配套资源。'}
                  </p>
                </header>
                {settingsPage === 'general' && (
                  <>
                    <section className="settings-group" aria-labelledby="settings-interaction">
                      <h4 id="settings-interaction">操作与显示</h4>
                      <div className="settings-card">
                        <button
                          className={`settings-row settings-toggle ${preferences.showToolWindowNames ? 'active' : ''}`}
                          role="switch"
                          aria-label="显示工具窗口名称"
                          aria-checked={preferences.showToolWindowNames}
                          onClick={() =>
                            setPreferences((p) => ({
                              ...p,
                              showToolWindowNames: !p.showToolWindowNames,
                            }))
                          }
                        >
                          <span className="settings-row-copy">
                            <strong>显示工具窗口名称</strong>
                            <small>开启后显示图标与名称，关闭时仅显示图标</small>
                          </span>
                          <span className="toggle-switch" aria-hidden="true" />
                        </button>
                        <button
                          className={`settings-row settings-toggle ${wheelResize ? 'active' : ''}`}
                          role="switch"
                          aria-checked={wheelResize}
                          onClick={() => setWheelResize((value) => !value)}
                        >
                          <span className="settings-row-copy">
                            <strong>悬停选中序号时，滚轮调整大小</strong>
                            <small>鼠标移开后恢复文档滚轮行为；Ctrl＋滚轮始终缩放</small>
                          </span>
                          <span className="toggle-switch" aria-hidden="true" />
                        </button>
                        <button
                          className={`settings-row settings-toggle ${session?.compatibility ? 'active' : ''}`}
                          disabled={!session || busy}
                          aria-pressed={session?.compatibility ?? false}
                          onClick={changeCompatibility}
                        >
                          <span className="settings-row-copy">
                            <strong>{session?.compatibility ? '兼容模式已开启' : '启用兼容模式'}</strong>
                            <small>
                              {!session
                                ? '打开 PDF 后可用，适用于字体或显示异常'
                                : '显示异常时尝试；保留标注重新加载，速度可能降低'}
                            </small>
                          </span>
                          <span className="toggle-switch" aria-hidden="true" />
                        </button>
                      </div>
                    </section>
                    <section className="settings-group" aria-labelledby="settings-reveal-animation">
                      <h4 id="settings-reveal-animation">识别动画与视角跟随</h4>
                      <div className="settings-card">
                        <button
                          type="button"
                          className={`settings-row settings-toggle ${preferences.revealAnimationEnabled ? 'active' : ''}`}
                          role="switch"
                          aria-checked={preferences.revealAnimationEnabled}
                          onClick={() =>
                            setPreferences((p) => ({
                              ...p,
                              revealAnimationEnabled: !p.revealAnimationEnabled,
                            }))
                          }
                        >
                          <span className="settings-row-copy">
                            <strong>全自动 / 整页 OCR 逐个弹出动画</strong>
                            <small>识别完成后，气泡序号、捕获框与引导线按顺序快速依次弹出（默认开启）</small>
                          </span>
                          <span className="toggle-switch" aria-hidden="true" />
                        </button>
                        <div
                          className={`settings-row settings-reveal-speed-row ${!preferences.revealAnimationEnabled ? 'is-disabled' : ''}`}
                        >
                          <div className="settings-row-copy">
                            <strong>弹出动画速度</strong>
                            <small>单个标注间隔 {preferences.revealAnimationSpeed} ms（数值越小越快）</small>
                          </div>
                          <div className="settings-speed-controls">
                            <div className="settings-speed-presets" role="group" aria-label="动画速度档位">
                              {(
                                [
                                  ['极速', 35],
                                  ['快速', 75],
                                  ['适中', 140],
                                  ['舒缓', 240],
                                ] as const
                              ).map(([label, ms]) => (
                                <button
                                  key={label}
                                  type="button"
                                  disabled={!preferences.revealAnimationEnabled}
                                  className={`settings-speed-chip ${preferences.revealAnimationSpeed === ms ? 'active' : ''}`}
                                  onClick={() =>
                                    setPreferences((p) => ({ ...p, revealAnimationSpeed: ms }))
                                  }
                                >
                                  {label}
                                </button>
                              ))}
                            </div>
                            <input
                              type="range"
                              aria-label="弹出动画间隔毫秒"
                              min={25}
                              max={300}
                              step={5}
                              disabled={!preferences.revealAnimationEnabled}
                              value={preferences.revealAnimationSpeed}
                              onChange={(e) => {
                                const v = Number(e.currentTarget.value);
                                if (Number.isFinite(v)) {
                                  setPreferences((p) => ({ ...p, revealAnimationSpeed: v }));
                                }
                              }}
                            />
                          </div>
                        </div>
                        <button
                          type="button"
                          className={`settings-row settings-toggle ${preferences.revealFollowCamera ? 'active' : ''}`}
                          role="switch"
                          disabled={!preferences.revealAnimationEnabled}
                          aria-checked={preferences.revealFollowCamera}
                          onClick={() =>
                            setPreferences((p) => ({
                              ...p,
                              revealFollowCamera: !p.revealFollowCamera,
                            }))
                          }
                        >
                          <span className="settings-row-copy">
                            <strong>动画过程视角自动跟随切换</strong>
                            <small>标注逐个弹出时，画布视角自动平滑移动跟随当前项并支持跨页切换</small>
                          </span>
                          <span className="toggle-switch" aria-hidden="true" />
                        </button>
                      </div>
                    </section>
                    <section className="settings-group" aria-labelledby="settings-spacing">
                      <h4 id="settings-spacing">画布留白与页面间距</h4>
                      <div className="settings-card">
                        {(
                          [
                            ['paddingX', '左右留白', '纸张左右两侧各预留的距离'],
                            ['paddingY', '上下留白', '文档顶部与底部各预留的距离'],
                            ['gap', '页面间距', '相邻两页之间的距离'],
                          ] as const
                        ).map(([key, label, hint]) => (
                          <div className="settings-row settings-spacing-row" key={key}>
                            <label className="settings-row-copy" htmlFor={`page-spacing-${key}`}>
                              <strong>{label}</strong>
                              <small>{hint}，设为 0 可取消</small>
                            </label>
                            <div className="settings-spacing-controls">
                              <input
                                type="range"
                                aria-label={`${label}滑条`}
                                min={0}
                                max={MAX_PAGE_SPACING}
                                step={1}
                                value={preferences.pageSpacing[key]}
                                onChange={(event) => {
                                  const value = Number(event.currentTarget.value);
                                  setPreferences((p) => ({
                                    ...p,
                                    pageSpacing: { ...p.pageSpacing, [key]: value },
                                  }));
                                }}
                              />
                              <NumberField
                                id={`page-spacing-${key}`}
                                label={label}
                                value={preferences.pageSpacing[key]}
                                min={0}
                                max={MAX_PAGE_SPACING}
                                unit="px"
                                onChange={(value) =>
                                  setPreferences((p) => ({
                                    ...p,
                                    pageSpacing: { ...p.pageSpacing, [key]: value },
                                  }))
                                }
                              />
                            </div>
                          </div>
                        ))}
                        <div className="settings-row">
                          <span className="settings-row-copy">
                            <small>
                              调整后立即生效并自动记住；左右留白在“适应宽度”时生效，缩小时纸张仍会居中。
                            </small>
                          </span>
                          <button
                            className="settings-text-button"
                            onClick={() =>
                              setPreferences((p) => ({
                                ...p,
                                pageSpacing: { ...DEFAULT_PAGE_SPACING },
                              }))
                            }
                          >
                            恢复默认间距
                          </button>
                        </div>
                      </div>
                    </section>
                    <section className="settings-group" aria-labelledby="settings-local">
                      <h4 id="settings-local">工作台与数据</h4>
                      <div className="settings-card">
                        <div className="settings-row">
                          <span className="settings-row-copy">
                            <strong>自动记住工作台</strong>
                            <small>布局、操作习惯、标注样式与导出选项自动保存</small>
                          </span>
                          <button
                            className="settings-text-button"
                            onClick={() => {
                              setSidebarOpen(false);
                              setSidebarTab('pages');
                              setInspectorPlacement('toolbar');
                              setPreferences((p) => ({
                                ...p,
                                showToolWindowNames: false,
                                pageSpacing: { ...DEFAULT_PAGE_SPACING },
                              }));
                              setWheelZoom(false);
                              setZoomMode('fit');
                              viewer.current?.fit();
                              setSettings(false);
                            }}
                          >
                            恢复默认布局
                          </button>
                        </div>
                        <div className="settings-row">
                          <span className="settings-row-copy">
                            <strong>本机草稿缓存</strong>
                            <small>
                              {cacheStats
                                ? `已保存 ${cacheStats.draftCount} 份图纸 · 占用 ${formatFileSize(cacheStats.totalBytes)} / ${formatFileSize(cacheStats.limitBytes)}（超限自动清理最久未用）`
                                : '每份 PDF 按内容去重落盘保存，超限自动按 LRU 清理，可在主软件设置调整上限'}
                            </small>
                          </span>
                          <button
                            className="settings-text-button settings-danger-action"
                            disabled={busy}
                            onClick={() => {
                              setClearDraftError('');
                              setConfirmClearDrafts(true);
                            }}
                          >
                            清除本机草稿
                          </button>
                        </div>
                      </div>
                    </section>
                  </>
                )}
                {settingsPage === 'tolerance' && (
                  <ToleranceSettingsPanel
                    standards={preferences.toleranceStandards}
                    activeStandardId={activeStandard.id}
                    autoRenumberOnDelete={preferences.autoRenumberOnDelete}
                    gdtBlankMode={preferences.gdtBlankMode}
                    keySymbolFilter={preferences.keySymbolFilter}
                    onChangeStandards={(nextStandards, nextActiveId) => {
                      const targetId = nextActiveId ?? activeStandard.id;
                      const switched = nextActiveId !== undefined && nextActiveId !== activeStandard.id;
                      applyActiveToleranceStandard(targetId, nextStandards, { silent: !switched });
                    }}
                    onSelectActive={(id) => applyActiveToleranceStandard(id)}
                    onAutoRenumberChange={(autoRenumberOnDelete) =>
                      setPreferences((p) => ({ ...p, autoRenumberOnDelete }))
                    }
                    onGdtBlankModeChange={(gdtBlankMode) =>
                      setPreferences((p) => ({ ...p, gdtBlankMode }))
                    }
                    onKeySymbolFilterChange={(keySymbolFilter) =>
                      setPreferences((p) => ({ ...p, keySymbolFilter }))
                    }
                  />
                )}
                {settingsPage === 'shortcuts' && (
                  <section className="settings-group" aria-label="工作台快捷键">
                    <h4>操作快捷键</h4>
                    <div className="shortcut-grid">
                      <span>
                        最近工作<kbd>⌘ / Ctrl P</kbd>
                      </span>
                      <span>
                        选择工具<kbd>V</kbd>
                      </span>
                      <span>
                        添加序号<kbd>N</kbd>
                      </span>
                      <span>
                        退出添加，恢复原工具<kbd>Esc / 右键</kbd>
                      </span>
                      <span>
                        平移工具<kbd>H</kbd>
                      </span>
                      <span>
                        临时平移<kbd>Space</kbd>
                      </span>
                      <span>
                        撤销<kbd>⌘ / Ctrl Z</kbd>
                      </span>
                      <span>
                        重做<kbd>⌘ / Ctrl ⇧ Z</kbd>
                      </span>
                      <span>
                        多选 / 框选<kbd>Shift</kbd>
                      </span>
                      <span>
                        编辑序号<kbd>双击 / Enter</kbd>
                      </span>
                      <span>
                        方向微调<kbd>↑ ↓ ← →</kbd>
                      </span>
                      <span>
                        保存 PDF<kbd>⌘ / Ctrl S</kbd>
                      </span>
                      <span>
                        滚轮翻页 / 缩放<kbd>W</kbd>
                      </span>
                      <span>
                        缩小 / 放大选中序号<kbd>[ / ]</kbd>
                      </span>
                      <span>
                        缩放文档<kbd>Ctrl + 滚轮</kbd>
                      </span>
                    </div>
                  </section>
                )}
                {settingsPage === 'resources' && (
                  <>
                    <section className="settings-group" aria-label="本地 OCR 离线模型">
                      <h4>本地 OCR 离线模型</h4>
                      <div className="settings-card">
                        <div className="settings-row">
                          <span className="settings-row-copy">
                            <strong>RapidOCR 识别模型（按需下载）</strong>
                            <small>
                              {(() => {
                                const ready = resolveReadyOcrModel(
                                  ocrModels,
                                  preferences.activeOcrModelId,
                                );
                                if (ready) {
                                  return `已就绪：${ready.name}（占用 ${formatFileSize(ready.installedBytes)}，本地离线运行）`;
                                }
                                return '尚未下载本地 OCR 模型；首次使用框选 OCR 或扫描图识别时将自动提示选择下载';
                              })()}
                            </small>
                          </span>
                          <button
                            type="button"
                            className="settings-text-button"
                            onClick={() => void openOcrModelManager()}
                          >
                            选择 / 管理模型
                          </button>
                        </div>
                      </div>
                    </section>
                    <section className="settings-group" aria-label="隐私与资源说明">
                      <h4>本机处理与离线资源</h4>
                      <div className="settings-help">
                        <p>
                          PDF 仅在桌面应用本机内存中解析、标注与导出，绝不上传至任何远程服务器。如需跨电脑继续编辑，请在导出菜单开启“允许二次编辑”后保存 PDF。
                        </p>
                        <p>
                          中文字体映射（CMaps）、标准字体、ICC 与图像解码器均随桌面程序内置，无需联网或额外安装系统字体。原 PDF 未嵌入的专用字体仍可能存在替代差异。
                        </p>
                        <p>
                          资源加载失败会自动重试，也可手动重新加载。软件版本更新由桌面端内置自动更新统一管理。
                        </p>
                        <button
                          className="reload-resources"
                          onClick={retryResources}
                          disabled={!session || busy}
                        >
                          <RotateCw size={14} />
                          重新加载资源与图纸
                        </button>
                      </div>
                      {resourceErrors.length > 0 && (
                        <div className="diagnostic-errors" role="alert">
                          {resourceErrors.map((error) => (
                            <p key={error}>{error}</p>
                          ))}
                          <p>重新加载后若仍失败，请检查应用资源包是否完整。重试会保留已有标注。</p>
                        </div>
                      )}
                    </section>
                  </>
                )}
              </div>
            </div>
          )}
        </Dialog>
      )}
      {ocrModelDialog && (
        <OcrModelDialog
          models={ocrModels}
          activeModelId={preferences.activeOcrModelId}
          mode={ocrModelDialog.mode}
          reason={ocrModelDialog.reason}
          onModelsUpdated={setOcrModels}
          onSelectActiveModel={(modelId) =>
            setPreferences((p) => ({ ...p, activeOcrModelId: modelId }))
          }
          onReady={(model) => {
            setOcrModelDialog(null);
            setPreferences((p) => ({ ...p, activeOcrModelId: model.id }));
            const pendingAction = pendingOcrActionRef.current;
            pendingOcrActionRef.current = null;
            if (!pendingAction) {
              notify(`已启用本地 OCR 模型：${model.name}`);
              return;
            }
            if (pendingAction.kind === 'region') {
              activateRegionOcrTool(pendingAction.markerId);
            } else if (pendingAction.kind === 'auto') {
              setTimeout(() => {
                void runAutoRecognize(pendingAction.mode);
              }, 0);
            }
          }}
          onClose={() => {
            pendingOcrActionRef.current = null;
            setOcrModelDialog(null);
          }}
        />
      )}
      {draggingFile && (
        <div className="file-drop-overlay">
          <div>
            <FileUp size={40} />
            <strong>{busy ? '请等待当前操作完成' : '松开以打开 PDF'}</strong>
            <span>文档仅在本机处理</span>
          </div>
        </div>
      )}
    </div>
    </FolioDialogContext.Provider>
  );
});
