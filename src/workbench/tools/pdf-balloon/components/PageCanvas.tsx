import { memo, useEffect, useRef, useState } from 'react';
import { RotateCw, AlertTriangle } from 'lucide-react';
import type { RenderTask, PDFPageProxy } from 'pdfjs-dist';
import type { PdfSession, Rect } from '../types';
import { contains, renderRegion } from '../core/geometry';
import { renderQueue } from '../core/renderQueue';

interface Props {
  session: PdfSession;
  index: number;
  scale: number;
  viewport: Rect;
  thumbnail?: boolean;
  /** True when the page currently intersects the visible viewport (higher render priority) */
  inViewport?: boolean;
  onReady?: (sessionId: string) => void;
}

/**
 * Lightweight session-scoped LRU cache of full-page overview canvases (~1400px max side).
 * Ensures fast scrolling across pages or panning at high zoom NEVER flashes white blank regions:
 * the persistent overview backdrop is always visible immediately beneath the hi-res viewport tile.
 */
const MAX_BACKDROP_CACHE = 10;
const MAX_BACKDROP_DIM = 1440;
let cachedSessionId = '';
const backdropCache = new Map<string, HTMLCanvasElement>();

function pruneBackdropCache(sessionId: string) {
  if (cachedSessionId && cachedSessionId !== sessionId) {
    for (const c of backdropCache.values()) {
      c.width = c.height = 0;
    }
    backdropCache.clear();
  }
  cachedSessionId = sessionId;
}

function getCachedBackdrop(sessionId: string, index: number): HTMLCanvasElement | null {
  pruneBackdropCache(sessionId);
  const key = `${sessionId}:${index}`;
  const hit = backdropCache.get(key);
  if (!hit) return null;
  // Refresh LRU recency
  backdropCache.delete(key);
  backdropCache.set(key, hit);
  return hit;
}

function storeCachedBackdrop(sessionId: string, index: number, source: HTMLCanvasElement) {
  if (!source.width || !source.height) return;
  pruneBackdropCache(sessionId);
  const key = `${sessionId}:${index}`;
  const scale = Math.min(1, MAX_BACKDROP_DIM / Math.max(source.width, source.height));
  const w = Math.max(1, Math.round(source.width * scale));
  const h = Math.max(1, Math.round(source.height * scale));
  const copy = document.createElement('canvas');
  copy.width = w;
  copy.height = h;
  const ctx = copy.getContext('2d');
  if (!ctx) return;
  ctx.drawImage(source, 0, 0, w, h);

  const prev = backdropCache.get(key);
  if (prev) {
    prev.width = prev.height = 0;
    backdropCache.delete(key);
  }
  backdropCache.set(key, copy);

  while (backdropCache.size > MAX_BACKDROP_CACHE) {
    const oldestKey = backdropCache.keys().next().value;
    if (!oldestKey) break;
    const oldCanvas = backdropCache.get(oldestKey);
    if (oldCanvas) oldCanvas.width = oldCanvas.height = 0;
    backdropCache.delete(oldestKey);
  }
}

function paintBackdropElement(host: HTMLDivElement | null, source: HTMLCanvasElement) {
  if (!host || !source.width || !source.height) return;
  const canvas = document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  canvas.dataset.pdfCanvas = 'backdrop';
  canvas.style.left = '0px';
  canvas.style.top = '0px';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.drawImage(source, 0, 0);
  const previous = host.querySelector('canvas');
  host.replaceChildren(canvas);
  if (previous) previous.width = previous.height = 0;
}

export const PageCanvas = memo(
  function PageCanvas({
    session,
    index,
    scale,
    viewport,
    thumbnail = false,
    inViewport = true,
    onReady,
  }: Props) {
    const backdropHost = useRef<HTMLDivElement>(null);
    const detailHost = useRef<HTMLDivElement>(null);
    const completed = useRef<{ scale: number; region: Rect } | null>(null);
    const inFlight = useRef<{
      scale: number;
      region: Rect;
      controller: AbortController;
      task?: RenderTask;
    } | null>(null);
    const hasBackdrop = useRef(false);
    const debounceTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const lastDetailStart = useRef(0);
    const prevGeom = useRef<{ scale: number; width: number; height: number } | null>(null);

    const [error, setError] = useState('');
    const [retry, setRetry] = useState(0);
    const [ready, setReady] = useState(() => !thumbnail && Boolean(getCachedBackdrop(session.id, index)));
    const latest = useRef({ scale, onReady });
    latest.current = { scale, onReady };

    // 1. Persistent full-page backdrop layer (non-thumbnail):
    // Paints synchronously from LRU cache on mount (0ms!) or renders once in the background
    // so zooming & high-speed scrolling NEVER reveal white empty canvas gaps.
    useEffect(() => {
      if (thumbnail) return;
      hasBackdrop.current = false;
      const cached = getCachedBackdrop(session.id, index);
      if (cached) {
        paintBackdropElement(backdropHost.current, cached);
        hasBackdrop.current = true;
        setReady(true);
        latest.current.onReady?.(session.id);
        return;
      }

      const controller = new AbortController();
      let task: RenderTask | undefined;
      const pageInfo = session.pages[index];
      const backdropScale = Math.min(
        1.8,
        MAX_BACKDROP_DIM / Math.max(pageInfo.width, pageInfo.height, 1),
      );

      void renderQueue
        .schedule(
          async () => {
            if (controller.signal.aborted || hasBackdrop.current) return;
            const page = await session.doc.getPage(index + 1);
            if (controller.signal.aborted || hasBackdrop.current) return;
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.ceil(pageInfo.width * backdropScale));
            canvas.height = Math.max(1, Math.ceil(pageInfo.height * backdropScale));
            try {
              task = page.render({
                canvas,
                viewport: page.getViewport({ scale: backdropScale }),
                background: '#ffffff',
              });
              await task.promise;
              if (controller.signal.aborted) {
                canvas.width = canvas.height = 0;
                return;
              }
              storeCachedBackdrop(session.id, index, canvas);
              if (!hasBackdrop.current) {
                paintBackdropElement(backdropHost.current, canvas);
                hasBackdrop.current = true;
                setReady(true);
                latest.current.onReady?.(session.id);
              }
              canvas.width = canvas.height = 0;
            } catch {
              canvas.width = canvas.height = 0;
            }
          },
          controller.signal,
          inViewport ? 18 : 4,
        )
        .catch(() => {});

      return () => {
        controller.abort();
        task?.cancel();
      };
    }, [session, index, thumbnail, retry]);

    // 2. High-DPI detail layer: renders exact visible region + generous overscan buffer.
    // Never cancels an in-flight render that already covers the current viewport!
    useEffect(() => {
      const element = detailHost.current;
      if (!element) return;
      const pageInfo = session.pages[index];
      const { region, output } = renderRegion(
        pageInfo,
        scale,
        viewport,
        thumbnail ? 1 : devicePixelRatio,
      );
      if (!region.width || !region.height) return;
      const need: Rect = {
        x: Math.max(0, viewport.x),
        y: Math.max(0, viewport.y),
        width: Math.max(0, Math.min(pageInfo.width - Math.max(0, viewport.x), viewport.width)),
        height: Math.max(0, Math.min(pageInfo.height - Math.max(0, viewport.y), viewport.height)),
      };

      if (completed.current?.scale === scale && contains(completed.current.region, need)) {
        latest.current.onReady?.(session.id);
        return;
      }

      // If an in-flight render at the same scale already covers the current viewport, let it finish!
      if (inFlight.current?.scale === scale && contains(inFlight.current.region, need)) {
        return;
      }

      clearTimeout(debounceTimer.current);
      if (inFlight.current) {
        inFlight.current.controller.abort();
        inFlight.current.task?.cancel();
        inFlight.current = null;
      }

      const now = performance.now();
      const elapsed = now - lastDetailStart.current;
      const geomChanged =
        prevGeom.current !== null &&
        (prevGeom.current.scale !== scale ||
          Math.abs(prevGeom.current.width - viewport.width) > 1 ||
          Math.abs(prevGeom.current.height - viewport.height) > 1);
      prevGeom.current = { scale, width: viewport.width, height: viewport.height };

      // - Thumbnails wait 240ms on initial sidebar open so the 200ms slide animation finishes at 60 FPS.
      // - Scale/resize changes use a clean trailing 120ms debounce (backdrop + scaled canvas cover smoothly).
      // - Pure scroll/pan keeps immediate initial render & 28ms/110ms streaming so fast scroll never blanks.
      const delay = thumbnail
        ? 240
        : !completed.current
          ? 0
          : geomChanged
            ? 120
            : elapsed >= 110
              ? 0
              : 28;
      const priority = thumbnail ? 0 : inViewport ? 24 : 8;

      debounceTimer.current = setTimeout(() => {
        lastDetailStart.current = performance.now();
        const controller = new AbortController();
        const flight: {
          scale: number;
          region: Rect;
          controller: AbortController;
          task?: RenderTask;
        } = { scale, region, controller };
        inFlight.current = flight;

        void renderQueue
          .schedule(
            async () => {
              let page: PDFPageProxy | undefined;
              let canvas: HTMLCanvasElement | undefined;
              page = await session.doc.getPage(index + 1);
              if (controller.signal.aborted) return;
              let last: unknown;
              for (let attempt = 0; attempt < 2; attempt++) {
                if (controller.signal.aborted) return;
                canvas = document.createElement('canvas');
                const k = scale * output * (attempt ? 0.65 : 1);
                canvas.width = Math.max(1, Math.ceil(region.width * k));
                canvas.height = Math.max(1, Math.ceil(region.height * k));
                canvas.dataset.pdfCanvas = thumbnail ? 'thumbnail' : 'page';
                canvas.style.left = `${region.x * latest.current.scale}px`;
                canvas.style.top = `${region.y * latest.current.scale}px`;
                canvas.style.width = `${region.width * latest.current.scale}px`;
                canvas.style.height = `${region.height * latest.current.scale}px`;
                try {
                  const task = page.render({
                    canvas,
                    viewport: page.getViewport({
                      scale: k,
                      offsetX: -region.x * k,
                      offsetY: -region.y * k,
                    }),
                    background: '#ffffff',
                  });
                  flight.task = task;
                  await task.promise;
                  if (controller.signal.aborted) {
                    canvas.width = canvas.height = 0;
                    return;
                  }
                  const previous = element.querySelector('canvas');
                  element.replaceChildren(canvas);
                  if (previous) previous.width = previous.height = 0;
                  completed.current = { scale, region };
                  if (inFlight.current === flight) inFlight.current = null;

                  // Opportunistically populate backdrop cache for free when full page was rendered
                  const isFullPage =
                    !thumbnail &&
                    region.x <= 0.5 &&
                    region.y <= 0.5 &&
                    region.width >= pageInfo.width - 0.5 &&
                    region.height >= pageInfo.height - 0.5;
                  if (isFullPage && !hasBackdrop.current) {
                    storeCachedBackdrop(session.id, index, canvas);
                    paintBackdropElement(backdropHost.current, canvas);
                    hasBackdrop.current = true;
                  }

                  setError('');
                  setReady(true);
                  latest.current.onReady?.(session.id);
                  return;
                } catch (e) {
                  canvas.width = canvas.height = 0;
                  if (
                    controller.signal.aborted ||
                    (e as Error).name === 'RenderingCancelledException'
                  )
                    return;
                  last = e;
                }
              }
              throw last;
            },
            controller.signal,
            priority,
          )
          .catch((e) => {
            if (inFlight.current === flight) inFlight.current = null;
            if (!controller.signal.aborted) {
              setError(e instanceof Error ? e.message : '无法显示此页');
              latest.current.onReady?.(session.id);
            }
          });
      }, delay);
    }, [
      session,
      index,
      scale,
      viewport.x,
      viewport.y,
      viewport.width,
      viewport.height,
      thumbnail,
      inViewport,
      retry,
    ]);

    // Smoothly rescale existing detail canvas during live zoom before the next hi-res tile arrives
    useEffect(() => {
      const element = detailHost.current,
        result = completed.current;
      const canvas = element?.querySelector('canvas');
      if (canvas && result) {
        canvas.style.left = `${result.region.x * scale}px`;
        canvas.style.top = `${result.region.y * scale}px`;
        canvas.style.width = `${result.region.width * scale}px`;
        canvas.style.height = `${result.region.height * scale}px`;
      }
    }, [scale]);

    // Clean up DOM canvases & in-flight tasks on unmount / session switch
    useEffect(() => {
      const detailEl = detailHost.current;
      const bgEl = backdropHost.current;
      return () => {
        clearTimeout(debounceTimer.current);
        if (inFlight.current) {
          inFlight.current.controller.abort();
          inFlight.current.task?.cancel();
          inFlight.current = null;
        }
        completed.current = null;
        for (const canvas of detailEl?.querySelectorAll('canvas') ?? [])
          canvas.width = canvas.height = 0;
        for (const canvas of bgEl?.querySelectorAll('canvas') ?? [])
          canvas.width = canvas.height = 0;
        // Only purge PDF.js internal page operator cache on very long documents (> 20 pages)
        // so normal engineering drawings scroll back and forth instantaneously.
        if (session.pages.length > 20) {
          void session.doc
            .getPage(index + 1)
            .then((page) => page.cleanup())
            .catch(() => {});
        }
      };
    }, [session, index]);

    return (
      <>
        {!thumbnail && <div ref={backdropHost} className="canvas-host canvas-backdrop-host" />}
        <div ref={detailHost} className="canvas-host canvas-detail-host" />
        {!ready && !error && (
          <div className="page-loading">
            <span className="spinner" />
            {!thumbnail && '正在绘制页面'}
          </div>
        )}
        {error && (
          <div className="page-error" role="alert">
            <AlertTriangle size={18} />
            <strong>第 {index + 1} 页显示失败</strong>
            <span>{error}</span>
            <button
              onClick={() => {
                completed.current = null;
                setRetry((n) => n + 1);
              }}
            >
              <RotateCw size={14} />
              重新渲染
            </button>
          </div>
        )}
      </>
    );
  },
  (a, b) =>
    a.session === b.session &&
    a.index === b.index &&
    a.scale === b.scale &&
    a.thumbnail === b.thumbnail &&
    a.inViewport === b.inViewport &&
    a.onReady === b.onReady &&
    a.viewport.x === b.viewport.x &&
    a.viewport.y === b.viewport.y &&
    a.viewport.width === b.viewport.width &&
    a.viewport.height === b.viewport.height,
);
