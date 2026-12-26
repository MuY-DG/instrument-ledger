import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type {
  DocumentView,
  KeySymbolKind,
  Marker,
  MarkerStyle,
  PdfSession,
  Rect,
  ToleranceStandard,
  Tool,
  ViewDisplayMode,
} from '../types';
import { clamp, nearestPage, pageLayout, visiblePages } from '../core/geometry';
import type { PageSpacing } from '../core/geometry';
import { markerBoxSize } from '../core/marker-size';
import {
  classifyKeySymbolPrefix,
  dimensionDetailedLabel,
  formatDimensionParts,
  recalculateMarkerDimension,
} from '../core/tolerance-rules';
import type { GdtSymbolChar } from '../core/gdt-symbols';
import {
  computeLeaderLineSegment,
  segmentIntersectsRect,
  type LeaderLineSegment,
} from '../core/vector-extract';
import { GdtSymbolIcon } from './GdtSymbolIcon';
import { PageCanvas } from './PageCanvas';
import { MarkerGlyph } from './MarkerGlyph';

export interface ViewerHandle {
  focus: () => void;
  jump: (number: number) => void;
  focusPoint: (
    page: number,
    x: number,
    y: number,
    options?: {
      center?: boolean;
      animate?: boolean;
      durationMs?: number;
      onlyIfOutsideMargin?: number;
    },
  ) => void;
  fit: () => void;
  zoom: (factor: number) => void;
  setZoom: (scale: number) => void;
}

export interface SnapHighlightPreview {
  page: number;
  rect: Rect;
  label?: string;
}

interface Props {
  active?: boolean;
  hostOverlayOpen?: boolean;
  session: PdfSession;
  markers: Marker[];
  selected: Set<string>;
  hoveredMarkerId: string | null;
  onHoverMarker: (id: string | null) => void;
  viewMode: ViewDisplayMode;
  showBalloons: boolean;
  showDimensionLabels: boolean;
  showCaptureBoxes: boolean;
  showLeaderLines: boolean;
  poppingMarkerIds?: Set<string>;
  activeStandard: ToleranceStandard;
  snapPreview?: SnapHighlightPreview | null;
  onMarkerPointerMove?: (pos: { page: number; x: number; y: number } | null) => void;
  onOcrRegionSelect?: (page: number, rect: Rect) => void;
  tool: Tool;
  style: MarkerStyle;
  nextNumber: number;
  scale: number;
  wheelZoom: boolean;
  wheelResize: boolean;
  onResize: (delta: number, group: object) => void;
  onResizeHover: (hovered: boolean) => void;
  disabled?: boolean;
  onScale: (scale: number) => void;
  onPage: (number: number) => void;
  onSelect: (ids: Set<string>) => void;
  onAdd: (page: number, x: number, y: number) => void;
  onExitMarkerMode: () => void;
  onCommit: (items: Marker[]) => void;
  onDelete: (ids: Set<string>) => void;
  onEdit: (id: string) => void;
  onFirstPaint?: (sessionId: string) => void;
  zoomMode: 'fit' | 'custom';
  pageSpacing: PageSpacing;
  onZoomMode: (mode: 'fit' | 'custom') => void;
  initialView?: DocumentView;
  onViewChange: (sessionId: string, view: DocumentView) => void;
}

interface Gesture {
  pointerId: number;
  kind: 'pan' | 'select' | 'drag' | 'place' | 'ocr-region';
  x: number;
  y: number;
  moved: boolean;
  scrollLeft: number;
  scrollTop: number;
  original: Marker[];
  ids: Set<string>;
  primary?: Marker;
  offsetX?: number;
  offsetY?: number;
  additive?: boolean;
  ocrPage?: number;
  ocrPageBounds?: DOMRect;
}

interface WheelGesture {
  kind: 'resize' | 'scroll' | 'zoom';
  context: readonly unknown[];
  at: number;
  group: object;
  remainder: number;
}

interface DimensionTagLayout {
  markerId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontPt: number;
  padXPt: number;
  text: string;
  valueText: string;
  tolText: string;
  prefixTag?: string;
  keyKind?: KeySymbolKind;
  gdtSymbol?: GdtSymbolChar;
  gdtSymbolName?: string;
  gdtDatum?: string;
  detailedLabel: string;
  sourceKind: string;
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

function pointToRectDist(px: number, py: number, r: Rect): number {
  const dx = Math.max(r.x - px, 0, px - (r.x + r.width));
  const dy = Math.max(r.y - py, 0, py - (r.y + r.height));
  return Math.hypot(dx, dy);
}

function computePageDimensionTags(
  pageMarkers: Marker[],
  pageWidth: number,
  pageHeight: number,
  activeStandard: ToleranceStandard,
): Map<string, DimensionTagLayout> {
  const result = new Map<string, DimensionTagLayout>();
  if (!pageMarkers.length) return result;

  const balloonInfos = pageMarkers.map((m) => {
    const b = markerBoxSize(m, m.number);
    const r = Math.max(0, m.size / 2);
    return {
      id: m.id,
      x: m.x,
      y: m.y,
      rect: { x: m.x - b / 2 - 1, y: m.y - b / 2 - 1, width: b + 2, height: b + 2 },
      leader: m.dimension?.bbox ? computeLeaderLineSegment(m.x, m.y, r, m.dimension.bbox) : null,
    };
  });
  const captureBoxes: Rect[] = pageMarkers
    .map((m) => m.dimension?.bbox)
    .filter((b): b is Rect => Boolean(b));
  const leaders: Array<{ id: string; seg: LeaderLineSegment }> = balloonInfos
    .filter((b): b is typeof b & { leader: LeaderLineSegment } => b.leader !== null)
    .map((b) => ({ id: b.id, seg: b.leader }));

  const placedTags: Rect[] = [];

  // Process markers in stable top-to-bottom, left-to-right order
  const ordered = [...pageMarkers].sort((a, b) => a.y - b.y || a.x - b.x || a.number - b.number);

  for (const m of ordered) {
    const resolvedDim = m.dimension
      ? recalculateMarkerDimension(m.dimension, activeStandard)
      : undefined;
    const parts = formatDimensionParts(resolvedDim);
    const datumSuffix = parts.gdtDatum ? ` ${parts.gdtDatum}` : '';
    const bodyText = parts.tolText
      ? `${parts.valueText}${datumSuffix} ${parts.tolText}`
      : `${parts.valueText}${datumSuffix}`;
    const text = parts.gdtSymbol ? `${parts.gdtSymbol} ${bodyText}` : bodyText;
    if (!parts.valueText) continue;

    // Scale tag directly proportional to this balloon's circle diameter
    const circlePt = Math.max(6, m.size > 0 ? m.size : m.textSize * 1.85);
    const box = markerBoxSize(m, m.number);
    const fontPt = Math.max(4.2, circlePt * 0.48);
    const height = Math.max(6.5, circlePt * 0.88);
    const padXPt = Math.max(1.8, circlePt * 0.22);
    let estUnits = parts.gdtSymbol ? 1.35 : 0;
    if (parts.prefixTag) {
      estUnits += Array.from(parts.prefixTag).reduce(
        (acc, ch) => acc + (ch.charCodeAt(0) > 127 ? 0.96 : 0.56),
        0.55,
      );
    }
    for (const ch of bodyText) {
      if (ch === ' ') estUnits += 0.34;
      else if (ch === '.' || ch === '/' || ch === '|') estUnits += 0.36;
      else if (ch === '+' || ch === '-' || ch === '±') estUnits += 0.62;
      else if (ch === 'Ø') estUnits += 0.72;
      else if (ch.charCodeAt(0) > 127) estUnits += 0.95;
      else estUnits += 0.58;
    }
    const width = estUnits * fontPt + padXPt * 2 + 1.5;
    const gap = Math.max(1.8, circlePt * 0.16);
    const halfStepY = height * 0.62;

    // Orient preferred tag placement outward away from this marker's own capture box
    // so flow reads cleanly: [Box] --- (N) [Tag]  or  [Tag] (N) --- [Box]
    const rightPos: [number, number] = [m.x + box / 2 + gap, m.y - height / 2];
    const leftPos: [number, number] = [m.x - box / 2 - gap - width, m.y - height / 2];
    const topPos: [number, number] = [m.x - width / 2, m.y - box / 2 - gap - height];
    const botPos: [number, number] = [m.x - width / 2, m.y + box / 2 + gap];
    const rightUp: [number, number] = [m.x + box / 2 + gap, m.y - height / 2 - halfStepY];
    const rightDn: [number, number] = [m.x + box / 2 + gap, m.y - height / 2 + halfStepY];
    const leftUp: [number, number] = [m.x - box / 2 - gap - width, m.y - height / 2 - halfStepY];
    const leftDn: [number, number] = [m.x - box / 2 - gap - width, m.y - height / 2 + halfStepY];
    const topRight: [number, number] = [m.x + box * 0.15, m.y - box / 2 - gap - height];
    const topLeft: [number, number] = [m.x - box * 0.15 - width, m.y - box / 2 - gap - height];
    const botRight: [number, number] = [m.x + box * 0.15, m.y + box / 2 + gap];
    const botLeft: [number, number] = [m.x - box * 0.15 - width, m.y + box / 2 + gap];

    const ownBbox = m.dimension?.bbox;
    let probes: Array<[number, number]>;
    if (ownBbox) {
      const bcx = ownBbox.x + ownBbox.width / 2;
      const bcy = ownBbox.y + ownBbox.height / 2;
      const dx = m.x - bcx;
      const dy = m.y - bcy;
      if (Math.abs(dx) >= ownBbox.width * 0.35 && dx > 0) {
        // Balloon is to the RIGHT of box -> prefer Right, then Right-nudge, Top/Bot, Left
        probes = [rightPos, rightUp, rightDn, topRight, botRight, topPos, botPos, leftPos, leftUp, leftDn];
      } else if (Math.abs(dx) >= ownBbox.width * 0.35 && dx < 0) {
        // Balloon is to the LEFT of box -> prefer Left, then Left-nudge, Top/Bot, Right
        probes = [leftPos, leftUp, leftDn, topLeft, botLeft, topPos, botPos, rightPos, rightUp, rightDn];
      } else if (dy < 0) {
        // Balloon is ABOVE box -> prefer Right, Left, Top (avoid Bottom over box)
        probes = [rightPos, leftPos, topPos, topRight, topLeft, rightUp, leftUp, botPos];
      } else {
        // Balloon is BELOW box -> prefer Right, Left, Bottom (avoid Top over box)
        probes = [rightPos, leftPos, botPos, botRight, botLeft, rightDn, leftDn, topPos];
      }
    } else {
      probes = [rightPos, leftPos, topPos, botPos, rightUp, rightDn, leftUp, leftDn];
    }

    let bestX = clamp(probes[0][0], 2, Math.max(2, pageWidth - width - 2));
    let bestY = clamp(probes[0][1], 2, Math.max(2, pageHeight - height - 2));
    let bestScore = Infinity;

    for (let pi = 0; pi < probes.length; pi++) {
      const px = clamp(probes[pi][0], 2, Math.max(2, pageWidth - width - 2));
      const py = clamp(probes[pi][1], 2, Math.max(2, pageHeight - height - 2));
      const rect: Rect = { x: px, y: py, width, height };
      const paddedRect: Rect = { x: px - 1, y: py - 1, width: width + 2, height: height + 2 };

      const ownEdgeDist = pointToRectDist(m.x, m.y, rect);
      let score = pi * 2.2 + ownEdgeDist * 0.8;

      for (const other of placedTags) {
        if (rectsOverlap(paddedRect, other)) score += 520;
      }
      for (const b of balloonInfos) {
        if (rectsOverlap(rect, b.rect)) score += 340;
        // Strongly prevent marker A's tag from sitting closer to sibling balloon B than to A!
        if (b.id !== m.id) {
          const otherDist = pointToRectDist(b.x, b.y, rect);
          if (otherDist < ownEdgeDist + 3.5) {
            score += 240 + (ownEdgeDist + 3.5 - otherDist) * 20;
          }
        }
      }
      for (const c of captureBoxes) {
        if (rectsOverlap(rect, c)) score += 160;
      }
      for (const ld of leaders) {
        if (segmentIntersectsRect(ld.seg.x1, ld.seg.y1, ld.seg.x2, ld.seg.y2, rect)) {
          score += ld.id === m.id ? 200 : 130;
        }
      }

      if (score < bestScore) {
        bestScore = score;
        bestX = px;
        bestY = py;
      }
      if (bestScore < 10) break;
    }

    placedTags.push({ x: bestX, y: bestY, width, height });
    result.set(m.id, {
      markerId: m.id,
      x: bestX,
      y: bestY,
      width,
      height,
      fontPt,
      padXPt,
      text,
      valueText: parts.valueText,
      tolText: parts.tolText,
      prefixTag: parts.prefixTag,
      keyKind: parts.keyKind,
      gdtSymbol: parts.gdtSymbol,
      gdtSymbolName: parts.gdtSymbolName,
      gdtDatum: parts.gdtDatum,
      detailedLabel: dimensionDetailedLabel(resolvedDim),
      sourceKind: resolvedDim?.sourceKind ?? 'manual',
    });
  }

  return result;
}

export const Viewer = memo(
  forwardRef<ViewerHandle, Props>(function Viewer(props, ref) {
  const {
    active = true,
    hostOverlayOpen = false,
    session,
    markers,
    selected,
    hoveredMarkerId,
    onHoverMarker,
    viewMode,
    showBalloons,
    showDimensionLabels,
    showCaptureBoxes,
    showLeaderLines,
    poppingMarkerIds,
    activeStandard,
    snapPreview,
    tool,
    style,
    nextNumber,
    scale,
    pageSpacing,
    onScale,
    onPage,
    onSelect,
    onAdd,
    onCommit,
    onDelete,
    onEdit,
  } = props;
  const root = useRef<HTMLDivElement>(null),
    ghost = useRef<HTMLDivElement>(null),
    gesture = useRef<Gesture | null>(null),
    space = useRef(false);
  const [restoredSessionId, setRestoredSessionId] = useState<string>();
  const restoring = restoredSessionId !== session.id;
  const [view, setView] = useState({ top: 0, left: 0, width: 1000, height: 700 });
  const [selectionBox, setSelectionBox] = useState<Rect | null>(null),
    [ocrBox, setOcrBox] = useState<Rect | null>(null),
    [preview, setPreview] = useState<Marker[] | null>(null),
    [panning, setPanning] = useState(false);
  const previewRef = useRef<Marker[] | null>(null),
    frame = useRef(0),
    navigationFrame = useRef(0),
    scrollAnimFrame = useRef(0),
    moveFrame = useRef(0);
  const latest = useRef(props);
  latest.current = props;
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const control = useRef(false);
  const wheelGesture = useRef<WheelGesture | null>(null);
  const wheelTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // React 18 compatible `inert` synchronization
  useEffect(() => {
    const el = root.current as (HTMLDivElement & { inert?: boolean }) | null;
    if (el) el.inert = Boolean(props.disabled);
  }, [props.disabled]);

  const selectedAt = useCallback((x: number, y: number) => {
    const element = document.elementFromPoint(x, y);
    if (element?.closest('[data-delete]')) return false;
    const marker = element?.closest<HTMLElement>('[data-marker]');
    if (
      !marker ||
      !root.current?.contains(marker) ||
      !latest.current.selected.has(marker.dataset.marker!)
    )
      return false;
    const bounds = marker.getBoundingClientRect();
    if (marker.dataset.noCircle === 'true') {
      return x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom;
    }
    return (
      Math.hypot(x - bounds.left - bounds.width / 2, y - bounds.top - bounds.height / 2) <=
      Math.max(bounds.width / 2, 10)
    );
  }, []);

  const updateResizeHover = useCallback(() => {
    const p = latest.current;
    const activeGesture = wheelGesture.current;
    const hovering =
      activeGesture && performance.now() - activeGesture.at < 200
        ? activeGesture.kind === 'resize'
        : !!pointer.current && selectedAt(pointer.current.x, pointer.current.y);
    p.onResizeHover(
      hovering &&
        p.wheelResize &&
        !p.disabled &&
        p.tool !== 'hand' &&
        !space.current &&
        !control.current &&
        !gesture.current &&
        !p.hostOverlayOpen &&
        !document.querySelector('.folio-workbench [role="dialog"]'),
    );
  }, [selectedAt]);

  const resetWheel = useCallback(() => {
    clearTimeout(wheelTimer.current);
    wheelGesture.current = null;
  }, []);

  const cancelGesture = useCallback(() => {
    const activeGesture = gesture.current;
    gesture.current = null;
    cancelAnimationFrame(moveFrame.current);
    if (activeGesture && root.current?.hasPointerCapture(activeGesture.pointerId))
      root.current.releasePointerCapture(activeGesture.pointerId);
    setPanning(false);
    setSelectionBox(null);
    setOcrBox(null);
    setPreview(null);
    previewRef.current = null;
    if (ghost.current) ghost.current.style.display = 'none';
    updateResizeHover();
  }, [updateResizeHover]);

  useEffect(() => {
    cancelGesture();
  }, [tool, active, cancelGesture]);

  useEffect(() => {
    updateResizeHover();
  }, [
    selected,
    markers,
    scale,
    tool,
    props.wheelResize,
    props.disabled,
    hostOverlayOpen,
    updateResizeHover,
  ]);

  const layout = useMemo(
    () => pageLayout(session.pages, scale, pageSpacing),
    [session, scale, pageSpacing],
  );
  const innerWidth = Math.max(view.width, layout.width);
  const pageOverscan =
    scale <= 2 ? Math.max(900, Math.round(view.height * 1.25)) : Math.max(400, Math.round(view.height * 0.5));
  const indices = visiblePages(
    layout.offsets,
    session.pages,
    scale,
    view.top,
    view.height,
    pageOverscan,
  );

  const byPage = useMemo(() => {
    const map = new Map<number, Marker[]>();
    for (const a of preview ?? markers) {
      const list = map.get(a.page) ?? [];
      list.push(a);
      map.set(a.page, list);
    }
    return map;
  }, [markers, preview]);

  const tagLayoutsByPage = useMemo(() => {
    const map = new Map<number, Map<string, DimensionTagLayout>>();
    if (viewMode !== 'balloon' || !showDimensionLabels) return map;
    for (const p of session.pages) {
      const list = byPage.get(p.number);
      if (list?.length) {
        map.set(p.number, computePageDimensionTags(list, p.width, p.height, activeStandard));
      }
    }
    return map;
  }, [byPage, session.pages, viewMode, showDimensionLabels, activeStandard]);

  const updateView = useCallback(() => {
    const el = root.current;
    if (!el || el.clientWidth === 0 || el.clientHeight === 0) return;
    const top = el.scrollTop;
    const left = el.scrollLeft;
    const width = el.clientWidth;
    const height = el.clientHeight;
    setView((prev) =>
      prev.top === top && prev.left === left && prev.width === width && prev.height === height
        ? prev
        : { top, left, width, height },
    );
  }, []);

  const previousLayout = useRef({ sessionId: session.id, layout, scale, spacing: pageSpacing });
  useLayoutEffect(() => {
    const previous = previousLayout.current;
    previousLayout.current = { sessionId: session.id, layout, scale, spacing: pageSpacing };
    const el = root.current;
    if (
      !el ||
      previous.sessionId !== session.id ||
      (previous.spacing.paddingX === pageSpacing.paddingX &&
        previous.spacing.paddingY === pageSpacing.paddingY &&
        previous.spacing.gap === pageSpacing.gap)
    )
      return;
    // Keep the same document point at the top when spacing changes, even far into a long PDF.
    cancelAnimationFrame(navigationFrame.current);
    let index = 0;
    for (let i = 0; i < session.pages.length; i++) {
      if (previous.layout.offsets[i] <= view.top) index = i;
      else break;
    }
    const oldLeft =
      (Math.max(view.width, previous.layout.width) - session.pages[index].width * previous.scale) /
      2;
    const newLeft =
      (Math.max(el.clientWidth, layout.width) - session.pages[index].width * scale) / 2;
    el.scrollTop =
      view.top === 0
        ? 0
        : layout.offsets[index] +
          ((view.top - previous.layout.offsets[index]) / previous.scale) * scale;
    el.scrollLeft =
      props.zoomMode === 'fit' ? 0 : newLeft + ((view.left - oldLeft) / previous.scale) * scale;
    updateView();
  }, [
    session.id,
    session.pages,
    layout,
    scale,
    pageSpacing,
    props.zoomMode,
    view.top,
    view.left,
    view.width,
    updateView,
  ]);

  const scheduleView = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(updateView);
  }, [updateView]);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    const observer = new ResizeObserver(() => {
      // Debounce container resizes (e.g. main sidebar / PDF sidebar slide animations) so
      // transitions stay locked at 60 FPS without per-frame React/PDF re-renders.
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(updateView, 180);
    });
    observer.observe(el);
    updateView();
    return () => {
      clearTimeout(resizeTimer);
      observer.disconnect();
      cancelAnimationFrame(frame.current);
      cancelAnimationFrame(navigationFrame.current);
      cancelAnimationFrame(scrollAnimFrame.current);
      cancelAnimationFrame(moveFrame.current);
    };
  }, [updateView]);

  const zoomAt = useCallback(
    (requested: number, cx?: number, cy?: number, mode: 'fit' | 'custom' = 'custom') => {
      const el = root.current;
      if (!el || el.clientWidth === 0) return;
      const { session, scale, onScale, pageSpacing } = latest.current,
        next = clamp(requested, 0.1, 32);
      const bounds = el.getBoundingClientRect(),
        rx = cx === undefined ? el.clientWidth / 2 : cx - bounds.left,
        ry = cy === undefined ? el.clientHeight / 2 : cy - bounds.top;
      const previousLayout = pageLayout(session.pages, scale, pageSpacing),
        nextLayout = pageLayout(session.pages, next, pageSpacing);
      const pointY = el.scrollTop + ry;
      let index = 0;
      for (let i = 0; i < session.pages.length; i++) {
        if (previousLayout.offsets[i] <= pointY) index = i;
        else break;
      }
      const page = session.pages[index],
        oldLeft = (Math.max(el.clientWidth, previousLayout.width) - page.width * scale) / 2;
      const x = (el.scrollLeft + rx - oldLeft) / scale,
        y = (pointY - previousLayout.offsets[index]) / scale;
      const atTop = el.scrollTop === 0;
      onScale(next);
      latest.current.onZoomMode(mode);
      cancelAnimationFrame(navigationFrame.current);
      navigationFrame.current = requestAnimationFrame(() => {
        const left = (Math.max(el.clientWidth, nextLayout.width) - page.width * next) / 2;
        el.scrollLeft = mode === 'fit' ? 0 : left + x * next - rx;
        el.scrollTop = mode === 'fit' && atTop ? 0 : nextLayout.offsets[index] + y * next - ry;
        updateView();
      });
    },
    [updateView],
  );

  const fit = useCallback(() => {
    const el = root.current;
    if (el && el.clientWidth > 0)
      zoomAt(
        (el.clientWidth - latest.current.pageSpacing.paddingX * 2) /
          latest.current.session.pages[0].width,
        undefined,
        undefined,
        'fit',
      );
  }, [zoomAt]);

  const jump = useCallback(
    (number: number) => {
      const el = root.current;
      if (!el) return;
      // A page jump supersedes a pending zoom anchor, after React applies its layout.
      cancelAnimationFrame(navigationFrame.current);
      navigationFrame.current = requestAnimationFrame(() => {
        const index = clamp(number - 1, 0, latest.current.session.pages.length - 1);
        const p = latest.current;
        const clearance =
          index === 0
            ? p.pageSpacing.paddingY
            : Math.min(24, p.pageSpacing.paddingY, p.pageSpacing.gap);
        el.scrollTop = pageLayout(p.session.pages, p.scale, p.pageSpacing).offsets[index] - clearance;
        updateView();
      });
    },
    [updateView],
  );

  const focusPoint = useCallback(
    (
      pageNumber: number,
      x: number,
      y: number,
      options: {
        center?: boolean;
        animate?: boolean;
        durationMs?: number;
        onlyIfOutsideMargin?: number;
      } = { center: true, animate: true },
    ) => {
      const el = root.current;
      if (!el) return;
      cancelAnimationFrame(navigationFrame.current);
      cancelAnimationFrame(scrollAnimFrame.current);
      navigationFrame.current = requestAnimationFrame(() => {
        const p = latest.current;
        const index = clamp(pageNumber - 1, 0, p.session.pages.length - 1);
        const page = p.session.pages[index];
        const nextLayout = pageLayout(p.session.pages, p.scale, p.pageSpacing);
        const targetInnerW = Math.max(el.clientWidth, nextLayout.width);
        const pageLeft = (targetInnerW - page.width * p.scale) / 2;
        const targetY = nextLayout.offsets[index] + y * p.scale;
        const targetX = pageLeft + x * p.scale;

        if (options.onlyIfOutsideMargin && options.onlyIfOutsideMargin > 0) {
          const mx = el.clientWidth * options.onlyIfOutsideMargin;
          const my = el.clientHeight * options.onlyIfOutsideMargin;
          const visLeft = el.scrollLeft + mx;
          const visRight = el.scrollLeft + el.clientWidth - mx;
          const visTop = el.scrollTop + my;
          const visBottom = el.scrollTop + el.clientHeight - my;
          if (targetX >= visLeft && targetX <= visRight && targetY >= visTop && targetY <= visBottom) {
            return;
          }
        }

        const maxTop = Math.max(0, el.scrollHeight - el.clientHeight);
        const maxLeft = Math.max(0, el.scrollWidth - el.clientWidth);
        const destTop = clamp(targetY - el.clientHeight / 2, 0, maxTop);
        const destLeft = clamp(targetX - el.clientWidth / 2, 0, maxLeft);

        const startTop = el.scrollTop;
        const startLeft = el.scrollLeft;
        const dist = Math.hypot(destLeft - startLeft, destTop - startTop);

        if (options.animate === false || dist < 2) {
          el.scrollLeft = destLeft;
          el.scrollTop = destTop;
          updateView();
          return;
        }

        // Smooth cubic ease-out scroll animation to center the target cleanly in view
        const duration = options.durationMs ?? clamp(dist * 0.28, 180, 360);
        const startTime = performance.now();
        const animateStep = (now: number) => {
          const rawT = Math.min(1, (now - startTime) / duration);
          const eased = 1 - Math.pow(1 - rawT, 3);
          el.scrollLeft = startLeft + (destLeft - startLeft) * eased;
          el.scrollTop = startTop + (destTop - startTop) * eased;
          if (rawT < 1) {
            scrollAnimFrame.current = requestAnimationFrame(animateStep);
          } else {
            scrollAnimFrame.current = 0;
            updateView();
          }
        };
        scrollAnimFrame.current = requestAnimationFrame(animateStep);
      });
    },
    [updateView],
  );

  useImperativeHandle(
    ref,
    () => ({
      focus: () => root.current?.focus({ preventScroll: true }),
      jump,
      focusPoint,
      fit,
      zoom: (factor) => zoomAt(latest.current.scale * factor),
      setZoom: (value) => zoomAt(value),
    }),
    [jump, focusPoint, fit, zoomAt],
  );

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    setRestoredSessionId(undefined);
    const saved = latest.current.initialView;
    const mode = saved?.zoomMode ?? latest.current.zoomMode;
    const widthBasis = el.clientWidth > 0 ? el.clientWidth : 900;
    const startScale =
      mode === 'fit'
        ? clamp((widthBasis - pageSpacing.paddingX * 2) / session.pages[0].width, 0.1, 32)
        : clamp(saved?.scale ?? latest.current.scale, 0.1, 32);
    onScale(startScale);
    latest.current.onZoomMode(mode);
    const index = clamp((saved?.page ?? 1) - 1, 0, session.pages.length - 1);
    const startLayout = pageLayout(session.pages, startScale, pageSpacing);
    const firstFrame = requestAnimationFrame(() => {
      const pageLeft =
        (Math.max(el.clientWidth, startLayout.width) - session.pages[index].width * startScale) / 2;
      el.scrollTop =
        saved?.y !== undefined
          ? startLayout.offsets[index] + saved.y * startScale
          : startLayout.offsets[index] -
            Math.min(pageSpacing.paddingY, index === 0 ? pageSpacing.paddingY : pageSpacing.gap);
      el.scrollLeft =
        mode === 'custom' && saved?.x !== undefined ? pageLeft + saved.x * startScale : 0;
      updateView();
      setRestoredSessionId(session.id);
    });
    return () => cancelAnimationFrame(firstFrame);
  }, [session.id]);

  useEffect(() => {
    if (restoring || props.zoomMode !== 'fit' || !active) return;
    const el = root.current;
    if (!el || el.clientWidth === 0) return;
    const target = clamp(
      (el.clientWidth - pageSpacing.paddingX * 2) / session.pages[0].width,
      0.1,
      32,
    );
    if (Math.abs(target - latest.current.scale) > 0.0001)
      zoomAt(target, undefined, undefined, 'fit');
  }, [view.width, pageSpacing.paddingX, props.zoomMode, restoring, session.id, active, zoomAt]);

  useEffect(() => {
    // A viewport entirely inside padding or a page gap has nothing to paint.
    // Release the loading screen so the user can scroll to the next paper.
    if (
      !restoring &&
      view.height > 0 &&
      visiblePages(layout.offsets, session.pages, scale, view.top, view.height, 0).length === 0
    )
      props.onFirstPaint?.(session.id);
  }, [restoring, view.top, view.height, layout, session, scale, props.onFirstPaint]);

  useEffect(() => {
    if (restoring || !active) return;
    const middle = view.top + view.height / 2;
    const best = nearestPage(layout.offsets, session.pages, scale, middle);
    onPage(best + 1);
    const left = (innerWidth - session.pages[best].width * scale) / 2;
    props.onViewChange(session.id, {
      page: best + 1,
      scale,
      zoomMode: props.zoomMode,
      x: (view.left - left) / scale,
      y: (view.top - layout.offsets[best]) / scale,
    });
  }, [
    view.top,
    view.left,
    view.height,
    view.width,
    layout,
    session,
    scale,
    onPage,
    props.onViewChange,
    props.zoomMode,
    restoring,
    active,
    innerWidth,
  ]);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const wheel = (event: WheelEvent) => {
      const p = latest.current;
      if (!event.deltaY && !event.deltaX) return;
      cancelAnimationFrame(scrollAnimFrame.current);
      pointer.current = { x: event.clientX, y: event.clientY };
      if (
        p.disabled ||
        p.hostOverlayOpen ||
        document.querySelector('.folio-workbench [role="dialog"]')
      ) {
        resetWheel();
        p.onResizeHover(false);
        return;
      }
      const now = performance.now();
      const context = [
        event.ctrlKey,
        p.wheelZoom,
        p.wheelResize,
        p.tool,
        space.current,
        gesture.current,
        p.selected,
      ];
      let activeGesture = wheelGesture.current;
      if (
        !activeGesture ||
        now - activeGesture.at >= 200 ||
        activeGesture.context.some((value, index) => value !== context[index])
      ) {
        const resizing =
          !event.ctrlKey &&
          p.wheelResize &&
          p.tool !== 'hand' &&
          !space.current &&
          !gesture.current &&
          Math.abs(event.deltaY) > Math.abs(event.deltaX) &&
          selectedAt(event.clientX, event.clientY);
        activeGesture = {
          kind: event.ctrlKey
            ? 'zoom'
            : resizing
              ? 'resize'
              : p.wheelZoom
                ? 'zoom'
                : 'scroll',
          context,
          at: now,
          group: {},
          remainder: 0,
        };
        wheelGesture.current = activeGesture;
      }
      activeGesture.at = now;
      clearTimeout(wheelTimer.current);
      wheelTimer.current = setTimeout(() => {
        wheelGesture.current = null;
        updateResizeHover();
      }, 200);
      updateResizeHover();
      if (activeGesture.kind === 'scroll') return;
      event.preventDefault();
      if (activeGesture.kind === 'resize') {
        const delta =
          event.deltaMode === 1
            ? (event.deltaY * 100) / 3
            : event.deltaMode === 2
              ? Math.sign(event.deltaY) * 100
              : event.deltaY;
        if (Math.sign(delta) !== Math.sign(activeGesture.remainder)) activeGesture.remainder = 0;
        activeGesture.remainder += clamp(delta, -500, 500);
        const steps = Math.trunc(activeGesture.remainder / 100);
        if (steps) {
          activeGesture.remainder -= steps * 100;
          const stepSize = event.shiftKey ? 1 : 0.1;
          p.onResize(-steps * stepSize, activeGesture.group);
        }
        return;
      }
      const delta = clamp(event.deltaY * (event.deltaMode === 1 ? 16 : 1), -300, 300);
      zoomAt(
        p.scale * Math.exp(-delta * (event.ctrlKey ? 0.008 : 0.0015)),
        event.clientX,
        event.clientY,
      );
    };
    el.addEventListener('wheel', wheel, { passive: false });

    const down = (e: KeyboardEvent) => {
      if (!latest.current.active || latest.current.hostOverlayOpen) return;
      if (e.key === 'Control') {
        control.current = true;
        resetWheel();
        updateResizeHover();
      }
      const target = e.target as HTMLElement;
      if (
        e.code === 'Space' &&
        !/INPUT|TEXTAREA|SELECT/.test(target.tagName) &&
        !target.isContentEditable &&
        !document.querySelector('.folio-workbench [role="dialog"]')
      ) {
        e.preventDefault();
        space.current = true;
        resetWheel();
        updateResizeHover();
        el.classList.add('space-pan');
        if (ghost.current) ghost.current.style.display = 'none';
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === 'Control') {
        control.current = false;
        resetWheel();
      }
      if (e.code === 'Space') {
        space.current = false;
        el.classList.remove('space-pan');
        resetWheel();
      }
      updateResizeHover();
    };
    const blur = () => {
      control.current = false;
      pointer.current = null;
      resetWheel();
      latest.current.onResizeHover(false);
      space.current = false;
      el.classList.remove('space-pan');
      cancelGesture();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      resetWheel();
      latest.current.onResizeHover(false);
      el.removeEventListener('wheel', wheel);
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [zoomAt, selectedAt, resetWheel, updateResizeHover, cancelGesture]);

  function hitPage(cx: number, cy: number) {
    const element = document.elementFromPoint(cx, cy)?.closest<HTMLElement>('[data-page]');
    if (!element || !root.current?.contains(element)) return null;
    return {
      element,
      number: Number(element.dataset.page),
      bounds: element.getBoundingClientRect(),
    };
  }

  function pointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    cancelAnimationFrame(scrollAnimFrame.current);
    pointer.current = { x: e.clientX, y: e.clientY };
    resetWheel();
    latest.current.onResizeHover(false);
    const el = root.current;
    if (!el || e.button > 1 || (e.target as Element).closest('.page-error')) return;
    el.focus({ preventScroll: true });
    const deleteId = (e.target as Element).closest<HTMLElement>('[data-delete]')?.dataset.delete;
    if (deleteId) {
      e.stopPropagation();
      onDelete(new Set([deleteId]));
      return;
    }

    // Clicking a capture box or dimension callout tag selects its linked marker cleanly
    const linkedId = (e.target as Element).closest<HTMLElement>('[data-linked-marker]')?.dataset
      .linkedMarker;
    if (linkedId && tool === 'select' && e.button === 0 && !space.current) {
      e.preventDefault();
      e.stopPropagation();
      onSelect(new Set([linkedId]));
      return;
    }

    const id = (e.target as Element).closest<HTMLElement>('[data-marker]')?.dataset.marker;
    let kind: Gesture['kind'] = 'select',
      ids = selected,
      primary: Marker | undefined,
      offsetX = 0,
      offsetY = 0,
      ocrPage: number | undefined,
      ocrPageBounds: DOMRect | undefined;
    if (e.button === 1 || space.current || tool === 'hand') kind = 'pan';
    else if (tool === 'ocr-region') {
      const pageHit = hitPage(e.clientX, e.clientY);
      if (!pageHit) return;
      kind = 'ocr-region';
      ocrPage = pageHit.number;
      ocrPageBounds = pageHit.bounds;
    } else if (id && viewMode === 'balloon') {
      if (e.shiftKey) {
        e.preventDefault();
        const next = new Set(selected);
        next.has(id) ? next.delete(id) : next.add(id);
        onSelect(next);
        return;
      }
      ids = selected.has(id) ? selected : new Set([id]);
      onSelect(ids);
      primary = markers.find((a) => a.id === id);
      const page = hitPage(e.clientX, e.clientY);
      if (!primary || !page) return;
      kind = 'drag';
      offsetX = primary.x - (e.clientX - page.bounds.left) / scale;
      offsetY = primary.y - (e.clientY - page.bounds.top) / scale;
    } else if (tool === 'marker') kind = 'place';
    else if (!e.shiftKey) onSelect(new Set());
    e.preventDefault();
    if (kind !== 'drag') el.setPointerCapture(e.pointerId);
    gesture.current = {
      pointerId: e.pointerId,
      kind,
      x: e.clientX,
      y: e.clientY,
      moved: false,
      scrollTop: el.scrollTop,
      scrollLeft: el.scrollLeft,
      original: markers,
      ids,
      primary,
      offsetX,
      offsetY,
      additive: e.shiftKey,
      ocrPage,
      ocrPageBounds,
    };
    if (kind === 'pan') setPanning(true);
  }

  function pointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    pointer.current = { x: e.clientX, y: e.clientY };
    updateResizeHover();
    const g = gesture.current,
      el = root.current;
    if (!el) return;
    const cx = e.clientX,
      cy = e.clientY;
    if (!g) {
      const pageHit = tool === 'marker' && !space.current ? hitPage(cx, cy) : null;
      const valid = Boolean(pageHit && !(e.target as Element).closest('[data-marker]'));
      if (ghost.current) {
        ghost.current.style.display = valid ? 'block' : 'none';
        ghost.current.style.left = cx + 'px';
        ghost.current.style.top = cy + 'px';
      }
      if (valid && pageHit) {
        latest.current.onMarkerPointerMove?.({
          page: pageHit.number,
          x: (cx - pageHit.bounds.left) / scale,
          y: (cy - pageHit.bounds.top) / scale,
        });
      } else {
        latest.current.onMarkerPointerMove?.(null);
      }
      return;
    }
    if (ghost.current) ghost.current.style.display = 'none';
    if (!g.moved && Math.hypot(cx - g.x, cy - g.y) < 3) return;
    g.moved = true;
    if (g.kind === 'drag' && !el.hasPointerCapture(e.pointerId)) el.setPointerCapture(e.pointerId);
    if (g.kind === 'pan') {
      el.scrollLeft = g.scrollLeft - (cx - g.x);
      el.scrollTop = g.scrollTop - (cy - g.y);
      return;
    }
    if (g.kind === 'select') {
      setSelectionBox({
        x: Math.min(cx, g.x),
        y: Math.min(cy, g.y),
        width: Math.abs(cx - g.x),
        height: Math.abs(cy - g.y),
      });
      return;
    }
    if (g.kind === 'ocr-region') {
      setOcrBox({
        x: Math.min(cx, g.x),
        y: Math.min(cy, g.y),
        width: Math.abs(cx - g.x),
        height: Math.abs(cy - g.y),
      });
      return;
    }
    if (g.kind !== 'drag' || !g.primary) return;
    const page = hitPage(cx, cy),
      samePage = g.original.filter((a) => g.ids.has(a.id)).every((a) => a.page === g.primary!.page);
    let next: Marker[];
    if (page && samePage) {
      const info = session.pages[page.number - 1],
        group = g.original.filter((a) => g.ids.has(a.id));
      const dxs = group.map((a) => a.x - g.primary!.x),
        dys = group.map((a) => a.y - g.primary!.y);
      const x = clamp(
        (cx - page.bounds.left) / scale + g.offsetX!,
        -Math.min(...dxs),
        info.width - Math.max(...dxs),
      );
      const y = clamp(
        (cy - page.bounds.top) / scale + g.offsetY!,
        -Math.min(...dys),
        info.height - Math.max(...dys),
      );
      next = g.original.map((a) =>
        g.ids.has(a.id)
          ? { ...a, page: page.number, x: x + a.x - g.primary!.x, y: y + a.y - g.primary!.y }
          : a,
      );
    } else {
      next = g.original.map((a) =>
        g.ids.has(a.id)
          ? {
              ...a,
              x: clamp(a.x + (cx - g.x) / scale, 0, session.pages[a.page - 1].width),
              y: clamp(a.y + (cy - g.y) / scale, 0, session.pages[a.page - 1].height),
            }
          : a,
      );
    }
    previewRef.current = next;
    cancelAnimationFrame(moveFrame.current);
    moveFrame.current = requestAnimationFrame(() => setPreview(next));
  }

  function pointerUp(e: ReactPointerEvent<HTMLDivElement>) {
    pointer.current = { x: e.clientX, y: e.clientY };
    const g = gesture.current;
    if (!g) return;
    gesture.current = null;
    cancelAnimationFrame(moveFrame.current);
    if (root.current?.hasPointerCapture(e.pointerId))
      root.current.releasePointerCapture(e.pointerId);
    if (g.kind === 'place' && !g.moved) {
      const page = hitPage(e.clientX, e.clientY);
      if (page)
        onAdd(
          page.number,
          (e.clientX - page.bounds.left) / scale,
          (e.clientY - page.bounds.top) / scale,
        );
    }
    if (g.kind === 'drag' && g.moved && previewRef.current) onCommit(previewRef.current);
    if (g.kind === 'select' && g.moved) {
      const ids = g.additive ? new Set(g.ids) : new Set<string>();
      const x1 = Math.min(g.x, e.clientX),
        x2 = Math.max(g.x, e.clientX),
        y1 = Math.min(g.y, e.clientY),
        y2 = Math.max(g.y, e.clientY);
      for (const a of markers) {
        const offset = layout.offsets[a.page - 1],
          left = (innerWidth - session.pages[a.page - 1].width * scale) / 2;
        const bounds = root.current!.getBoundingClientRect();
        const x = bounds.left + left + a.x * scale - root.current!.scrollLeft,
          y = bounds.top + offset + a.y * scale - root.current!.scrollTop;
        if (x >= x1 && x <= x2 && y >= y1 && y <= y2) ids.add(a.id);
      }
      onSelect(ids);
    }
    if (g.kind === 'ocr-region' && g.moved && g.ocrPage && g.ocrPageBounds) {
      const b = g.ocrPageBounds;
      const info = session.pages[g.ocrPage - 1];
      const rx1 = clamp((Math.min(g.x, e.clientX) - b.left) / scale, 0, info.width);
      const ry1 = clamp((Math.min(g.y, e.clientY) - b.top) / scale, 0, info.height);
      const rx2 = clamp((Math.max(g.x, e.clientX) - b.left) / scale, 0, info.width);
      const ry2 = clamp((Math.max(g.y, e.clientY) - b.top) / scale, 0, info.height);
      if (rx2 - rx1 >= 4 && ry2 - ry1 >= 4) {
        latest.current.onOcrRegionSelect?.(g.ocrPage, {
          x: rx1,
          y: ry1,
          width: rx2 - rx1,
          height: ry2 - ry1,
        });
      }
    }
    setPanning(false);
    setSelectionBox(null);
    setOcrBox(null);
    setPreview(null);
    previewRef.current = null;
    updateResizeHover();
  }

  return (
    <div
      ref={root}
      className={`viewer tool-${tool} ${panning ? 'panning' : ''}`}
      tabIndex={-1}
      role="region"
      aria-label="PDF 标注画布"
      data-testid="viewer"
      onScroll={() => {
        scheduleView();
        updateResizeHover();
      }}
      onPointerDown={pointerDown}
      onPointerMove={pointerMove}
      onPointerUp={pointerUp}
      onPointerCancel={cancelGesture}
      onContextMenu={(e) => {
        if ((tool !== 'marker' && tool !== 'ocr-region') || props.disabled) return;
        e.preventDefault();
        cancelGesture();
        resetWheel();
        root.current?.focus({ preventScroll: true });
        props.onExitMarkerMode();
      }}
      onPointerLeave={() => {
        pointer.current = null;
        updateResizeHover();
        if (ghost.current) ghost.current.style.display = 'none';
        latest.current.onMarkerPointerMove?.(null);
      }}
    >
      <div className="pages-space" style={{ width: innerWidth, height: layout.height }}>
        {indices.map((index) => {
          const page = session.pages[index],
            pageW = page.width * scale,
            pageH = page.height * scale,
            left = (innerWidth - pageW) / 2;
          const visible: Rect = {
            x: Math.max(0, (view.left - left) / scale),
            y: Math.max(0, (view.top - layout.offsets[index]) / scale),
            width: view.width / scale,
            height: view.height / scale,
          };
          const pageInView =
            layout.offsets[index] + pageH > view.top &&
            layout.offsets[index] < view.top + view.height;

          // Unclamped page-local viewport rectangle for accurate SVG cropping & off-screen marker culling
          const rawVisX = (view.left - left) / scale;
          const rawVisY = (view.top - layout.offsets[index]) / scale;
          const rawVisX2 = (view.left + view.width - left) / scale;
          const rawVisY2 = (view.top + view.height - layout.offsets[index]) / scale;
          const svgPad = 240;
          const svgX = Math.max(0, Math.floor(rawVisX * scale - svgPad));
          const svgY = Math.max(0, Math.floor(rawVisY * scale - svgPad));
          const svgX2 = Math.min(Math.ceil(pageW), Math.ceil(rawVisX2 * scale + svgPad));
          const svgY2 = Math.min(Math.ceil(pageH), Math.ceil(rawVisY2 * scale + svgPad));
          const svgW = Math.max(0, svgX2 - svgX);
          const svgH = Math.max(0, svgY2 - svgY);

          const pageMarkers = byPage.get(page.number) ?? [];
          const pageTags = showDimensionLabels ? tagLayoutsByPage.get(page.number) : undefined;
          const cullPadPt = Math.max(24, svgPad / scale);
          const visMinX = rawVisX - cullPadPt;
          const visMinY = rawVisY - cullPadPt;
          const visMaxX = rawVisX2 + cullPadPt;
          const visMaxY = rawVisY2 + cullPadPt;

          const visiblePageMarkers =
            viewMode !== 'balloon' || pageMarkers.length === 0
              ? []
              : pageMarkers.filter((a) => {
                  if (
                    hoveredMarkerId === a.id ||
                    selected.has(a.id) ||
                    (poppingMarkerIds?.has(a.id) ?? false)
                  ) {
                    return true;
                  }
                  const r = markerBoxSize(a, a.number) / 2;
                  if (
                    a.x + r >= visMinX &&
                    a.x - r <= visMaxX &&
                    a.y + r >= visMinY &&
                    a.y - r <= visMaxY
                  ) {
                    return true;
                  }
                  const bbox = a.dimension?.bbox;
                  if (
                    bbox &&
                    bbox.x + bbox.width >= visMinX &&
                    bbox.x <= visMaxX &&
                    bbox.y + bbox.height >= visMinY &&
                    bbox.y <= visMaxY
                  ) {
                    return true;
                  }
                  const tag = pageTags?.get(a.id);
                  if (
                    tag &&
                    tag.x + tag.width >= visMinX &&
                    tag.x <= visMaxX &&
                    tag.y + tag.height >= visMinY &&
                    tag.y <= visMaxY
                  ) {
                    return true;
                  }
                  return false;
                });

          return (
            <div
              className="pdf-page"
              data-page={page.number}
              key={`${session.id}-${page.number}`}
              style={{
                top: layout.offsets[index],
                left,
                width: pageW,
                height: pageH,
              }}
            >
              <PageCanvas
                session={session}
                index={index}
                scale={scale}
                viewport={visible}
                inViewport={pageInView}
                onReady={pageInView ? props.onFirstPaint : undefined}
              />
              {viewMode === 'balloon' && (
                <>
                  {/* Layer 1: Capture boxes around recognized dimensions */}
                  <div
                    className={`dimension-highlight-layer ${tool === 'select' ? 'is-interactive' : ''}`}
                  >
                    {visiblePageMarkers.map((a) => {
                      const bbox = a.dimension?.bbox;
                      if (!bbox) return null;
                      const isActive = hoveredMarkerId === a.id || selected.has(a.id);
                      const isPop = poppingMarkerIds?.has(a.id) ?? false;
                      const keyKind = classifyKeySymbolPrefix(a.dimension?.prefixTag);
                      if (!showCaptureBoxes && !isActive) return null;
                      return (
                        <div
                          key={`hl-${a.id}`}
                          data-highlight={a.id}
                          data-linked-marker={a.id}
                          className={`dimension-highlight-box ${isActive ? 'is-active' : ''} ${a.dimension?.sourceKind === 'gdt' ? 'is-gdt' : ''} ${keyKind ? `is-key-dim key-kind-${keyKind}` : ''} ${isPop ? 'is-pop-enter' : ''}`}
                          style={{
                            left: bbox.x * scale,
                            top: bbox.y * scale,
                            width: bbox.width * scale,
                            height: bbox.height * scale,
                          }}
                          onPointerEnter={() => onHoverMarker(a.id)}
                          onPointerLeave={() => {
                            if (hoveredMarkerId === a.id) onHoverMarker(null);
                          }}
                        />
                      );
                    })}
                    {snapPreview && snapPreview.page === page.number && (
                      <div
                        className="dimension-highlight-box is-snap-preview"
                        style={{
                          left: snapPreview.rect.x * scale,
                          top: snapPreview.rect.y * scale,
                          width: snapPreview.rect.width * scale,
                          height: snapPreview.rect.height * scale,
                        }}
                      >
                        {snapPreview.label && (
                          <span className="dimension-snap-tag">{snapPreview.label}</span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Layer 2: Viewport-cropped dashed leader lines (prevents multi-hundred-megapixel SVG backing stores at high zoom) */}
                  {showLeaderLines && showBalloons && svgW > 0 && svgH > 0 && visiblePageMarkers.length > 0 && (
                    <svg
                      className="leader-line-layer"
                      style={{ left: svgX, top: svgY, width: svgW, height: svgH }}
                      width={svgW}
                      height={svgH}
                      viewBox={`${svgX} ${svgY} ${svgW} ${svgH}`}
                      aria-hidden="true"
                    >
                      {visiblePageMarkers.map((a) => {
                        const bbox = a.dimension?.bbox;
                        if (!bbox) return null;
                        const seg = computeLeaderLineSegment(
                          a.x * scale,
                          a.y * scale,
                          Math.max(0, (a.size / 2) * scale),
                          {
                            x: bbox.x * scale,
                            y: bbox.y * scale,
                            width: bbox.width * scale,
                            height: bbox.height * scale,
                          },
                          showCaptureBoxes ? 0 : 1.5,
                        );
                        if (!seg) return null;
                        const isActive = hoveredMarkerId === a.id || selected.has(a.id);
                        const isPop = poppingMarkerIds?.has(a.id) ?? false;
                        return (
                          <g
                            key={`ld-${a.id}`}
                            className={`leader-line-group ${isActive ? 'is-active' : ''} ${isPop ? 'is-pop-enter' : ''}`}
                          >
                            <line
                              x1={seg.x1}
                              y1={seg.y1}
                              x2={seg.x2}
                              y2={seg.y2}
                              stroke={isActive ? '#2563eb' : (a.borderColor ?? '#dc4c3e')}
                              strokeWidth={isActive ? 1.9 : 1.25}
                              strokeDasharray="3.5 2.5"
                              strokeLinecap="round"
                            />
                            <circle
                              cx={seg.x2}
                              cy={seg.y2}
                              r={isActive ? 2.5 : 1.75}
                              fill={isActive ? '#2563eb' : '#16a34a'}
                              stroke="#ffffff"
                              strokeWidth={0.9}
                            />
                          </g>
                        );
                      })}
                    </svg>
                  )}

                  {/* Layer 3: Balloons + Proportional Non-Overlapping Dimension Tags */}
                  <div className="marker-layer">
                    {visiblePageMarkers.map((a) => {
                      const box = markerBoxSize(a, a.number);
                      const isHovered = hoveredMarkerId === a.id;
                      const isSelected = selected.has(a.id);
                      const isActive = isHovered || isSelected;
                      const isPop = poppingMarkerIds?.has(a.id) ?? false;
                      const tagLayout = pageTags?.get(a.id);

                      return (
                        <div key={a.id} className="marker-node-wrap">
                          {showBalloons && (
                            <div
                              data-marker={a.id}
                              data-no-circle={a.size <= 0 ? 'true' : undefined}
                              data-testid={`marker-${a.number}`}
                              role="button"
                              tabIndex={0}
                              aria-label={`序号 ${a.number}，第 ${a.page} 页`}
                              aria-pressed={isSelected}
                              title={
                                isSelected && props.wheelResize && tool !== 'hand'
                                  ? '滚轮调整大小（步长 0.1pt，Shift 步长 1pt）；[ 缩小，] 放大；Ctrl＋滚轮缩放文档'
                                  : a.dimension?.rawText
                                    ? `识别文本：${a.dimension.rawText}`
                                    : undefined
                              }
                              className={`marker ${isSelected ? 'is-selected' : ''} ${isHovered ? 'is-hovered' : ''} ${isPop ? 'is-pop-enter' : ''}`}
                              style={{
                                left: a.x * scale,
                                top: a.y * scale,
                                width: box * scale,
                                height: box * scale,
                              }}
                              onPointerEnter={() => onHoverMarker(a.id)}
                              onPointerLeave={() => {
                                if (hoveredMarkerId === a.id) onHoverMarker(null);
                              }}
                              onFocus={() => onSelect(new Set([a.id]))}
                              onDoubleClick={() => onEdit(a.id)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') onEdit(a.id);
                              }}
                            >
                              <MarkerGlyph style={a} number={a.number} />
                              {isSelected && (
                                <button
                                  className="marker-delete"
                                  data-delete={a.id}
                                  aria-label={`删除序号 ${a.number}`}
                                >
                                  ×
                                </button>
                              )}
                            </div>
                          )}
                          {tagLayout && (
                            <div
                              data-linked-marker={a.id}
                              className={`dimension-callout-tag ${isActive ? 'is-active' : ''} kind-${tagLayout.sourceKind} ${tagLayout.keyKind ? `is-key-dim key-kind-${tagLayout.keyKind}` : ''} ${isPop ? 'is-pop-enter' : ''}`}
                              style={{
                                left: tagLayout.x * scale,
                                top: tagLayout.y * scale,
                                height: tagLayout.height * scale,
                                paddingLeft: tagLayout.padXPt * scale,
                                paddingRight: tagLayout.padXPt * scale,
                                fontSize: tagLayout.fontPt * scale,
                              }}
                              onPointerEnter={() => onHoverMarker(a.id)}
                              onPointerLeave={() => {
                                if (hoveredMarkerId === a.id) onHoverMarker(null);
                              }}
                              onDoubleClick={(e) => {
                                e.stopPropagation();
                                onEdit(a.id);
                              }}
                              title={
                                a.dimension?.rawText
                                  ? `序号 #${a.number} · ${tagLayout.prefixTag ? `重点 ${tagLayout.prefixTag} · ` : ''}${tagLayout.detailedLabel} · 原文：${a.dimension.rawText}`
                                  : `序号 #${a.number} · ${tagLayout.detailedLabel}`
                              }
                            >
                              {tagLayout.prefixTag && tagLayout.keyKind && (
                                <span
                                  className={`dimension-callout-key-badge key-kind-${tagLayout.keyKind}`}
                                >
                                  {tagLayout.prefixTag}
                                </span>
                              )}
                              {tagLayout.gdtSymbol ? (
                                <span className="dimension-callout-val dimension-callout-gdt-inner">
                                  <GdtSymbolIcon
                                    symbol={tagLayout.gdtSymbol}
                                    size="1.08em"
                                    title={tagLayout.gdtSymbolName}
                                  />
                                  <span>{tagLayout.valueText}</span>
                                  {tagLayout.gdtDatum && (
                                    <span className="dimension-callout-datum">
                                      {tagLayout.gdtDatum}
                                    </span>
                                  )}
                                  {tagLayout.tolText && (
                                    <span className="dimension-callout-tol">
                                      {tagLayout.tolText}
                                    </span>
                                  )}
                                </span>
                              ) : (
                                <span className="dimension-callout-val">{tagLayout.text}</span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
              {(index === session.pages.length - 1 ? pageSpacing.paddingY : pageSpacing.gap) >=
                22 && <span className="page-label">{String(page.number).padStart(2, '0')}</span>}
            </div>
          );
        })}
      </div>
      <div
        className="marker ghost"
        ref={ghost}
        style={{
          display: 'none',
          width: markerBoxSize(style, nextNumber) * scale,
          height: markerBoxSize(style, nextNumber) * scale,
        }}
      >
        <MarkerGlyph style={style} number={nextNumber} />
      </div>
      {selectionBox && (
        <div
          className="selection-box"
          style={{
            left: selectionBox.x,
            top: selectionBox.y,
            width: selectionBox.width,
            height: selectionBox.height,
          }}
        />
      )}
      {ocrBox && (
        <div
          className="ocr-region-box"
          style={{
            left: ocrBox.x,
            top: ocrBox.y,
            width: ocrBox.width,
            height: ocrBox.height,
          }}
        />
      )}
    </div>
  );
  }),
);
