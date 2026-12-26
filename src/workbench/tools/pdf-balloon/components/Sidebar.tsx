import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  PanelsTopLeft,
  List,
  LockKeyhole,
  Circle,
  ScanSearch,
  ArrowUpDown,
  Pencil,
  Sparkles,
} from 'lucide-react';
import type { Marker, PdfSession, ToleranceStandard } from '../types';
import {
  dimensionDetailedLabel,
  formatDimensionParts,
  formatNumberCompact,
  getGdtSymbolMeta,
  recalculateMarkerDimension,
} from '../core/tolerance-rules';
import { GdtSymbolIcon } from './GdtSymbolIcon';
import { PageCanvas } from './PageCanvas';

export const Sidebar = memo(function Sidebar({
  open,
  session,
  markers,
  currentPage,
  onJump,
  onFocusMarker,
  selected,
  onSelect,
  hoveredMarkerId,
  onHoverMarker,
  poppingMarkerIds,
  onEditMarker,
  onStartRegionOcr,
  ocrTargetMarkerId,
  tab,
  onTab,
  standards,
  activeStandard,
  onSelectStandard,
  onRenumberAll,
  onRecognizeExisting,
  recognizing,
}: {
  open: boolean;
  session: PdfSession | null;
  markers: Marker[];
  currentPage: number;
  onJump: (page: number) => void;
  onFocusMarker: (marker: Marker) => void;
  selected: Set<string>;
  onSelect: (ids: Set<string>) => void;
  hoveredMarkerId: string | null;
  onHoverMarker: (id: string | null) => void;
  poppingMarkerIds?: Set<string>;
  onEditMarker: (id: string) => void;
  onStartRegionOcr: (markerId: string) => void;
  ocrTargetMarkerId: string | null;
  tab: 'pages' | 'markers';
  onTab: (tab: 'pages' | 'markers') => void;
  standards: ToleranceStandard[];
  activeStandard: ToleranceStandard;
  onSelectStandard: (id: string) => void;
  onRenumberAll: () => void;
  onRecognizeExisting: () => void;
  recognizing: boolean;
}) {
  const [top, setTop] = useState(0);
  const [markerFilter, setMarkerFilter] = useState<'all' | 'key'>('all');
  const [mountedThumbSessionId, setMountedThumbSessionId] = useState<string | null>(
    open && session ? session.id : null,
  );
  const scroll = useRef<HTMLDivElement>(null);
  const scrollAnimRef = useRef(0);
  const pointerInsideListRef = useRef(false);
  const rowRefs = useRef<Map<string, HTMLTableRowElement>>(new Map());
  const rowHeight = 132;

  useEffect(() => {
    if (open && session && mountedThumbSessionId !== session.id) {
      setMountedThumbSessionId(session.id);
    }
  }, [open, session, mountedThumbSessionId]);

  const keepThumbnailsMounted = open || (Boolean(session) && mountedThumbSessionId === session?.id);

  useEffect(() => {
    const el = scroll.current;
    if (!el || !open || tab !== 'pages' || !session) return;
    const itemTop = (currentPage - 1) * rowHeight;
    if (itemTop < el.scrollTop || itemTop + rowHeight > el.scrollTop + el.clientHeight)
      el.scrollTop = itemTop;
    const nextTop = el.scrollTop;
    setTop((prev) => (prev === nextTop ? prev : nextTop));
  }, [currentPage, tab, session?.id, open]);

  // Smoothly scroll the corresponding sidebar table row into view when hovering or selecting from the canvas
  const singleSelectedId = selected.size === 1 ? [...selected][0] : null;
  const scrollTargetId = hoveredMarkerId ?? singleSelectedId;

  useEffect(() => {
    if (!open || tab !== 'markers' || !scrollTargetId || pointerInsideListRef.current) return;
    const container = scroll.current;
    const rowEl = rowRefs.current.get(scrollTargetId);
    if (!container || !rowEl) return;

    const cRect = container.getBoundingClientRect();
    const rRect = rowEl.getBoundingClientRect();
    const headerReserve = 34;
    const pad = 12;
    if (rRect.top >= cRect.top + headerReserve && rRect.bottom <= cRect.bottom - pad) return;

    const currentTop = container.scrollTop;
    const targetTop = Math.max(
      0,
      Math.min(
        container.scrollHeight - container.clientHeight,
        currentTop + (rRect.top - cRect.top) - (container.clientHeight - rRect.height) / 2,
      ),
    );
    if (Math.abs(targetTop - currentTop) < 2) return;

    cancelAnimationFrame(scrollAnimRef.current);
    const startTime = performance.now();
    const duration = Math.min(260, Math.max(140, Math.abs(targetTop - currentTop) * 0.35));
    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      container.scrollTop = currentTop + (targetTop - currentTop) * t;
      if (t < 1) {
        scrollAnimRef.current = requestAnimationFrame(step);
      }
    };
    scrollAnimRef.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(scrollAnimRef.current);
  }, [open, tab, scrollTargetId]);

  const counts = useMemo(() => {
    const result = new Map<number, number>();
    markers.forEach((a) => result.set(a.page, (result.get(a.page) ?? 0) + 1));
    return result;
  }, [markers]);

  const sortedMarkers = useMemo(
    () =>
      [...markers].sort(
        (a, b) => a.number - b.number || a.page - b.page || a.y - b.y || a.x - b.x,
      ),
    [markers],
  );

  const resolvedRows = useMemo(
    () =>
      sortedMarkers.map((a) => {
        const resolvedDim = a.dimension
          ? recalculateMarkerDimension(a.dimension, activeStandard)
          : undefined;
        const hasNominal =
          (resolvedDim?.nominal !== null && resolvedDim?.nominal !== undefined) ||
          Boolean(resolvedDim?.sourceKind === 'manual' && resolvedDim?.rawText?.trim());
        const parts = formatDimensionParts(resolvedDim);
        const gdtMeta =
          resolvedDim?.sourceKind === 'gdt' ? getGdtSymbolMeta(parts.gdtSymbol) : undefined;
        const nominalDisplay = parts.nominalText;
        const tolPlusDisplay = formatNumberCompact(resolvedDim?.tolPlus);
        const tolMinusDisplay = formatNumberCompact(resolvedDim?.tolMinus);
        const rowTooltip = [
          `序号 #${a.number}`,
          parts.prefixTag ? `重点尺寸 ${parts.prefixTag}` : null,
          resolvedDim ? dimensionDetailedLabel(resolvedDim) : '未识别',
          gdtMeta ? `${gdtMeta.category} · ${gdtMeta.featureType}` : null,
          parts.gdtDatum ? `基准 ${parts.gdtDatum}` : null,
          nominalDisplay ? `尺寸 ${nominalDisplay}` : '未识别尺寸',
          tolPlusDisplay || tolMinusDisplay
            ? `公差 +${tolPlusDisplay || '0'} / -${tolMinusDisplay || '0'}`
            : null,
          `第 ${a.page} 页`,
          resolvedDim?.rawText ? `原文：${resolvedDim.rawText}` : null,
          '双击编辑',
        ]
          .filter(Boolean)
          .join(' · ');

        return {
          marker: a,
          sourceKind: resolvedDim?.sourceKind ?? 'none',
          hasNominal,
          parts,
          nominalDisplay,
          tolPlusDisplay,
          tolMinusDisplay,
          rowTooltip,
        };
      }),
    [sortedMarkers, activeStandard],
  );

  const recognizedCount = useMemo(
    () => resolvedRows.filter((row) => row.hasNominal).length,
    [resolvedRows],
  );

  const keyDimCount = useMemo(
    () => resolvedRows.filter((row) => Boolean(row.parts.keyKind)).length,
    [resolvedRows],
  );

  const visibleRows = useMemo(
    () =>
      markerFilter === 'key' && keyDimCount > 0
        ? resolvedRows.filter((row) => Boolean(row.parts.keyKind))
        : resolvedRows,
    [resolvedRows, markerFilter, keyDimCount],
  );

  useEffect(() => {
    if (markerFilter === 'key' && keyDimCount === 0) {
      setMarkerFilter('all');
    }
  }, [markerFilter, keyDimCount]);

  const start = Math.max(0, Math.floor(top / rowHeight) - 1),
    end = Math.min(session?.pages.length ?? 0, start + 9);

  return (
    <aside className={`sidebar ${tab === 'markers' ? 'is-markers-tab' : ''}`}>
      <div className="side-tabs">
        <button
          className={tab === 'pages' ? 'active' : ''}
          onClick={() => onTab('pages')}
          aria-label={`页面 ${session?.pages.length ?? 0}`}
          title="页面"
          aria-pressed={tab === 'pages'}
        >
          <PanelsTopLeft size={15} />
          <span className="tool-window-name">页面</span>
          <span className="tool-window-count">{session?.pages.length ?? 0}</span>
        </button>
        <button
          className={tab === 'markers' ? 'active' : ''}
          onClick={() => onTab('markers')}
          aria-label={`标注 ${markers.length}`}
          title="标注数据"
          aria-pressed={tab === 'markers'}
        >
          <List size={15} />
          <span className="tool-window-name">标注</span>
          <span className="tool-window-count">{markers.length}</span>
        </button>
      </div>

      {session && tab === 'markers' && (
        <div className="sidebar-markers-toolbar">
          <div className="sidebar-standard-row">
            <select
              className="sidebar-standard-select"
              aria-label="当前未注公差约定"
              title="切换当前生效的未注公差约定（未注尺寸公差将自动重算）"
              value={activeStandard.id}
              onChange={(e) => onSelectStandard(e.target.value)}
            >
              {standards.map((std) => (
                <option key={std.id} value={std.id}>
                  {std.name}
                </option>
              ))}
            </select>
          </div>
          <div className="sidebar-quick-actions">
            <span className="sidebar-rec-stat" title="已识别尺寸的序号数量">
              已识 <strong>{recognizedCount}</strong> / {markers.length}
            </span>
            {keyDimCount > 0 && (
              <div className="sidebar-key-filter" role="group" aria-label="标注列表筛选">
                <button
                  type="button"
                  className={markerFilter === 'all' ? 'active' : ''}
                  aria-pressed={markerFilter === 'all'}
                  onClick={() => setMarkerFilter('all')}
                >
                  全部
                </button>
                <button
                  type="button"
                  className={markerFilter === 'key' ? 'active' : ''}
                  aria-pressed={markerFilter === 'key'}
                  title="仅查看带 【3】、▽、▼ 重点符号的标注"
                  onClick={() => setMarkerFilter('key')}
                >
                  重点 {keyDimCount}
                </button>
              </div>
            )}
            <div className="sidebar-quick-btns">
              <button
                type="button"
                className="sidebar-mini-btn"
                disabled={!markers.length || recognizing}
                title="为已有序号重新执行一对一矢量识别"
                onClick={onRecognizeExisting}
              >
                <Sparkles size={13} />
              </button>
              <button
                type="button"
                className="sidebar-mini-btn"
                disabled={!markers.length}
                title="按从上到下、从左到右顺序重排序号为 1..N"
                onClick={onRenumberAll}
              >
                <ArrowUpDown size={13} />
              </button>
            </div>
          </div>
        </div>
      )}

      <div
        ref={scroll}
        className={`side-scroll ${tab === 'markers' ? 'is-marker-table-scroll' : ''}`}
        onScroll={(e) => setTop(e.currentTarget.scrollTop)}
        onWheel={() => cancelAnimationFrame(scrollAnimRef.current)}
        onPointerEnter={() => {
          pointerInsideListRef.current = true;
        }}
        onPointerLeave={() => {
          pointerInsideListRef.current = false;
          onHoverMarker(null);
        }}
      >
        {!session ? (
          <div className="side-placeholder">
            <PanelsTopLeft size={28} />
            <p>
              打开 PDF 后
              <br />
              在这里浏览页面
            </p>
          </div>
        ) : tab === 'pages' ? (
          <div style={{ height: session.pages.length * rowHeight, position: 'relative' }}>
            {session.pages.slice(start, end).map((p, j) => {
              const scale = Math.min(124 / p.width, 88 / p.height),
                index = start + j;
              return (
                <button
                  className={`thumbnail-card ${currentPage === p.number ? 'current' : ''}`}
                  key={`${session.id}-${p.number}`}
                  style={{ position: 'absolute', top: index * rowHeight, left: 10, right: 10 }}
                  onClick={() => onJump(p.number)}
                  aria-label={`前往第 ${p.number} 页`}
                  aria-current={currentPage === p.number ? 'page' : undefined}
                >
                  <div
                    className="thumbnail-paper"
                    style={{ width: p.width * scale, height: p.height * scale }}
                  >
                    {keepThumbnailsMounted && (
                      <PageCanvas
                        session={session}
                        index={index}
                        scale={scale}
                        viewport={{ x: 0, y: 0, width: p.width, height: p.height }}
                        thumbnail
                      />
                    )}
                  </div>
                  <div className="thumbnail-caption">
                    <span>第 {p.number} 页</span>
                    {counts.get(p.number) ? (
                      <span className="marker-count">
                        <Circle size={10} />
                        {counts.get(p.number)}
                      </span>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>
        ) : !sortedMarkers.length ? (
          <div className="side-placeholder">
            <Circle size={28} />
            <p>
              还没有标注
              <br />按 N 手动添加，或点上方自动识别
            </p>
          </div>
        ) : (
          <table className="marker-data-table" aria-label="标注尺寸表">
            <thead>
              <tr>
                <th className="col-serial" scope="col">
                  序号
                </th>
                <th className="col-nominal" scope="col">
                  尺寸
                </th>
                <th className="col-tol" scope="col">
                  +Tol
                </th>
                <th className="col-tol" scope="col">
                  -Tol
                </th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map(
                ({
                  marker: a,
                  sourceKind,
                  hasNominal,
                  parts,
                  nominalDisplay,
                  tolPlusDisplay,
                  tolMinusDisplay,
                  rowTooltip,
                }) => {
                  const isSelected = selected.has(a.id);
                  const isHovered = hoveredMarkerId === a.id;
                  const isOcrTarget = ocrTargetMarkerId === a.id;
                  const isPop = poppingMarkerIds?.has(a.id) ?? false;

                  return (
                    <tr
                      key={a.id}
                      ref={(node) => {
                        if (node) rowRefs.current.set(a.id, node);
                        else rowRefs.current.delete(a.id);
                      }}
                      tabIndex={0}
                      aria-selected={isSelected}
                      title={rowTooltip}
                      className={`marker-table-row ${isSelected ? 'selected' : ''} ${isHovered ? 'is-hovered' : ''} ${isOcrTarget ? 'is-ocr-target' : ''} ${parts.keyKind ? `is-key-row key-kind-${parts.keyKind}` : ''} ${!hasNominal ? 'is-empty' : ''} ${isPop ? 'is-pop-enter' : ''}`}
                      onMouseEnter={() => onHoverMarker(a.id)}
                      onMouseLeave={() => {
                        if (hoveredMarkerId === a.id) onHoverMarker(null);
                      }}
                      onFocus={() => onHoverMarker(a.id)}
                      onClick={() => {
                        onSelect(new Set([a.id]));
                        onFocusMarker(a);
                      }}
                      onDoubleClick={() => onEditMarker(a.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          onEditMarker(a.id);
                        } else if (e.key === ' ') {
                          e.preventDefault();
                          onSelect(new Set([a.id]));
                          onFocusMarker(a);
                        }
                      }}
                    >
                      <td className="col-serial">{a.number}</td>
                      <td className={`col-nominal kind-${sourceKind}`}>
                        {parts.gdtSymbol ? (
                          <span className="marker-nominal-inline">
                            {parts.prefixTag && parts.keyKind && (
                              <span className={`marker-key-badge key-kind-${parts.keyKind}`}>
                                {parts.prefixTag}
                              </span>
                            )}
                            <GdtSymbolIcon
                              symbol={parts.gdtSymbol}
                              size={12}
                              title={parts.gdtSymbolName}
                            />
                            <span>{parts.valueText}</span>
                            {parts.gdtDatum && (
                              <span className="marker-datum-badge">{parts.gdtDatum}</span>
                            )}
                          </span>
                        ) : nominalDisplay ? (
                          <span className="marker-nominal-inline">
                            {parts.prefixTag && parts.keyKind && (
                              <span className={`marker-key-badge key-kind-${parts.keyKind}`}>
                                {parts.prefixTag}
                              </span>
                            )}
                            <span>{nominalDisplay}</span>
                          </span>
                        ) : (
                          <span className="marker-table-empty">—</span>
                        )}
                      </td>
                      <td className="col-tol">
                        {tolPlusDisplay || <span className="marker-table-empty">—</span>}
                      </td>
                      <td className="col-tol col-tol-last">
                        <span className="marker-tol-value">
                          {tolMinusDisplay || <span className="marker-table-empty">—</span>}
                        </span>
                        <span className="marker-table-row-actions">
                          <button
                            type="button"
                            className={`marker-row-icon-btn ${isOcrTarget ? 'active' : ''}`}
                            title="框选区域 OCR 识别此序号"
                            aria-label={`框选 OCR 识别序号 ${a.number}`}
                            disabled={recognizing}
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelect(new Set([a.id]));
                              onStartRegionOcr(a.id);
                            }}
                          >
                            <ScanSearch size={12} />
                          </button>
                          <button
                            type="button"
                            className="marker-row-icon-btn"
                            title="编辑序号与尺寸公差"
                            aria-label={`编辑序号 ${a.number} 的尺寸数据`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelect(new Set([a.id]));
                              onEditMarker(a.id);
                            }}
                          >
                            <Pencil size={12} />
                          </button>
                        </span>
                      </td>
                    </tr>
                  );
                },
              )}
            </tbody>
          </table>
        )}
      </div>
      <div className="local-note">
        <LockKeyhole size={13} />
        <span>PDF &amp; OCR 均在本地运行</span>
      </div>
    </aside>
  );
});
