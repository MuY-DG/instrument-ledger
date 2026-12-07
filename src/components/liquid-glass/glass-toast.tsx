'use client'

// GlassToast — news that arrives on the page. The page leans in towards the place the toast
// is about to stand, the toast comes up out of it, and a ripple runs out as the page lets go
// (glass-gather.ts). Toasts pile up behind the newest one. Press the pile and it opens into a
// list under a header of two glass buttons: one shows less (the list folds back into the pile),
// one clears it. Each toast is swiped away, closed from its corner, or leaves by itself.
//
// Adapted from liquidglass.onemorethink.dev (MIT — https://github.com/bilalgursen/liquid-glass)
// to run natively on React 18 + Tailwind CSS v3.4 with the verbatim WebGL2 optical glass engine.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type AnchorHTMLAttributes,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type FocusEvent,
  type HTMLAttributes,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'

import { getGlassEngine } from './engine'
import { GlassButton } from './glass-button'
import { GATHER, canGather, gatherPage } from './glass-gather'
import {
  GLASS_REVEAL,
  GlassLayer,
  GlassReveal,
  ensureHeadStyle,
  type GlassOptics,
} from './glass-layer'
import {
  toast as pageToaster,
  type GlassSwipeDirection,
  type GlassToastData,
  type GlassToasterApi,
} from './toast-store'

export {
  createToaster,
  toast,
  type GlassToastActionConfig,
  type GlassToastCancelConfig,
  type GlassToastData,
  type GlassToastOptions,
  type GlassToastPromiseOptions,
  type GlassToastType,
  type GlassToasterApi,
} from './toast-store'

export type GlassToasterProps = {
  /** Renders each toast, with `GlassToast` and its parts. Left out, every toast is a `GlassToast` with its icon, title, description, cancel button and action. */
  children?: (item: GlassToastData) => ReactNode
  /** Custom queue created with `createToaster()`. Defaults to the global `toast` queue. */
  toaster?: GlassToasterApi
  /** Edge of the viewport (`'top'` | `'bottom'`). Default `'top'`. */
  side?: 'top' | 'bottom'
  /** Horizontal alignment (`'start'` | `'center'` | `'end'`). Default `'end'`. */
  align?: 'start' | 'center' | 'end'
  /** Maximum number of visible toasts in the stack. Default `5`. */
  maxVisible?: number
  /** Keep the stack permanently expanded as a list. Default `false`. */
  expanded?: boolean
  /** The page leans in towards a toast as it arrives, and ripples as it lets go (default `true`). */
  gather?: boolean
  /** How far the stack keeps from the edges of the screen, in px (default 16). */
  offset?: number
  /** A name for the list, shown at the start of its header while the stack is open. */
  title?: ReactNode
  /** The words on the header's buttons, in the page's language (default `{ less: 'Show less', clear: 'Clear' }`). */
  labels?: { less?: string; clear?: string }
  /** The toasts' glass: how much tint covers the page (0–1, default 0.6). */
  tint?: number
  /** The toasts' glass: how much the page is frosted, in px like CSS `blur()` (default 10.25). */
  blur?: number
  /** Fine-tuning of the toasts' glass, merged over their own. */
  optics?: GlassOptics
  /** Stacking z-index of the toaster region (default 220). */
  zIndex?: number
  /** Accessible label for the notifications region. */
  'aria-label'?: string
  /** Classes for the region. */
  className?: string
}

export type GlassToastProps = {
  /** The toast's content: its parts, and anything of yours. Left out: the title, the description and the action. */
  children?: ReactNode
  /** What stands before the text, in place of the type's icon (an avatar, an app's mark). `null`: nothing. */
  icon?: ReactNode
  /** Classes for the toast: `rounded-[22px]` by default. */
  className?: string
} & Omit<HTMLAttributes<HTMLDivElement>, 'children' | 'className'>

const TINT = 0.6
const BLUR = 10.25
const OPTICS: GlassOptics = {
  bendMode: 'radial',
  borderColor: '#000000',
  borderAlpha: 0.08,
  borderWidth: 0.3,
  frostMix: 0.89,
  frostEdge: 1.15,
  saturation: 1.5,
  refraction: 1,
  bendDepth: 0.7,
  bendCurve: 12,
  dispersion: 0,
  magnify: 0,
  light: 0,
  cursorLight: false,
  shadow: 0,
}
const DARK = { tintColor: '#000000', borderColor: '#ffffff', borderAlpha: 0.79 }
const SLACK = { x: 96, y: 240, fixedWidth: true }
const GAP = 10
const ROW = 44
const HEAD = ROW + 10

export const HAZE = { x: 40, top: 50, bottom: 40, rampX: 143, rampTop: 120, rampBottom: 0, layers: 4, peak: 2 }

function hazeLayers(blur: number, cut: { left: number; right: number }) {
  const n = Math.max(1, Math.round(HAZE.layers))
  const squares = (n * (n + 1) * (2 * n + 1)) / 6
  const most = Math.max(0, blur * HAZE.peak)
  return Array.from({ length: n }, (_, i) => {
    const at = (length: number, step: number, less = 0) => `${((Math.max(0, length) * step) / n - less).toFixed(1)}px`
    const across = `linear-gradient(to right, transparent ${at(HAZE.rampX, i, cut.left)}, #000 ${at(HAZE.rampX, i + 1, cut.left)}, #000 calc(100% - ${at(HAZE.rampX, i + 1, cut.right)}), transparent calc(100% - ${at(HAZE.rampX, i, cut.right)}))`
    const down = `linear-gradient(to bottom, transparent ${at(HAZE.rampTop, i)}, #000 ${at(HAZE.rampTop, i + 1)}, #000 calc(100% - ${at(HAZE.rampBottom, i + 1)}), transparent calc(100% - ${at(HAZE.rampBottom, i)}))`
    return { blur: `blur(${((most * (i + 1)) / Math.sqrt(squares)).toFixed(2)}px)`, mask: `${across}, ${down}` }
  })
}

export const ARRIVE = { wait: 0.5, from: 0.8, mass: 1, stiffness: 256, damping: 19.2, haze: 40 }
export const LEAVE = { time: 0.15, blur: 10, scale: 1.03 }
const LEAD = 48

function springEasing({ mass, stiffness, damping }: { mass: number; stiffness: number; damping: number }) {
  const omega = Math.sqrt(Math.max(1, stiffness) / Math.max(0.05, mass))
  const zeta = Math.max(0.05, damping / (2 * Math.sqrt(Math.max(1, stiffness) * Math.max(0.05, mass))))
  const time = Math.min(3, Math.max(0.15, Math.log(500) / (Math.min(zeta, 1) * omega)))
  const at = (t: number) => {
    if (zeta < 1) {
      const wd = omega * Math.sqrt(1 - zeta * zeta)
      return 1 - Math.exp(-zeta * omega * t) * (Math.cos(wd * t) + ((zeta * omega) / wd) * Math.sin(wd * t))
    }
    return 1 - Math.exp(-omega * t) * (1 + omega * t)
  }
  const steps = 24
  const points = Array.from({ length: steps + 1 }, (_, i) => (i === steps ? 1 : Number(at((time * i) / steps).toFixed(3))))
  return { time, easing: `linear(${points.join(',')})` }
}

const GLASS_TOAST_CSS = `
[data-slot="toast-region"] {
  position: fixed;
  contain: layout;
  -webkit-tap-highlight-color: transparent;
  overflow: visible;
  pointer-events: none;
  height: var(--toast-front-height, 0px);
}
[data-slot="toast-region"][data-listed] {
  height: calc(var(--toast-stack-height, 0px) + max(0, var(--toast-count, 1) - 1) * var(--glass-toast-gap, 10px) + var(--glass-toast-head, 0px));
}
[data-glass-toast] {
  position: absolute;
  left: 0;
  right: 0;
  pointer-events: auto;
  transform-origin: bottom center;
  z-index: calc(100 - var(--glass-toast-index, var(--toast-index, 0)));
  height: calc(var(--glass-toast-open, 0) * var(--toast-height, 56px) + (1 - var(--glass-toast-open, 0)) * var(--toast-front-height, var(--toast-height, 56px)));
  translate: var(--toast-swipe-x, 0px) calc(var(--y, 0px) + var(--toast-swipe-y, 0px));
  scale: calc(1 - (1 - var(--glass-toast-open, 0)) * var(--glass-toast-index, var(--toast-index, 0)) * 0.05);
  transition: translate .45s cubic-bezier(.22,1,.36,1), scale .45s cubic-bezier(.22,1,.36,1), height .45s cubic-bezier(.22,1,.36,1), opacity .25s ease-out;
  touch-action: pan-y;
}
[data-glass-toast][data-front] {
  height: var(--toast-height, auto);
}
[data-glass-toast][data-side="top"] {
  top: 0;
  --y: calc(var(--glass-toast-open, 0) * (var(--glass-toast-offset, var(--toast-offset, 0px)) + var(--glass-toast-index, var(--toast-index, 0)) * var(--glass-toast-gap, 10px) + var(--glass-toast-head, 0px)) + (1 - var(--glass-toast-open, 0)) * var(--glass-toast-index, var(--toast-index, 0)) * 10px);
}
[data-glass-toast][data-side="bottom"] {
  bottom: 0;
  --glass-toast-after: max(0, var(--glass-toast-count, var(--toast-count, 1)) - 1 - var(--glass-toast-index, var(--toast-index, 0)));
  --y: calc(-1 * (var(--glass-toast-open, 0) * (var(--glass-toast-stack, var(--toast-stack-height, 0px)) - var(--glass-toast-offset, var(--toast-offset, 0px)) - var(--toast-height, 0px) + var(--glass-toast-after) * var(--glass-toast-gap, 10px)) + (1 - var(--glass-toast-open, 0)) * var(--glass-toast-after) * 10px));
}
[data-glass-toast][data-arriving] {
  transition: opacity .2s ease-out var(--glass-toast-wait, 0ms), scale var(--glass-toast-time, .6s) var(--glass-toast-spring, cubic-bezier(.22,1,.36,1)) var(--glass-toast-wait, 0ms), translate .45s cubic-bezier(.22,1,.36,1), height .45s cubic-bezier(.22,1,.36,1);
}
[data-glass-toast][data-starting-style] {
  opacity: 0;
  transition: none !important;
}
[data-glass-toast][data-starting-style][data-front] {
  scale: var(--glass-toast-from, 0.8);
}
[data-glass-toast][data-swiping] {
  transition: none !important;
}
[data-glass-toast][data-ending-style] {
  opacity: 0;
  pointer-events: none;
  scale: calc((1 - (1 - var(--glass-toast-open, 0)) * var(--glass-toast-index, var(--toast-index, 0)) * 0.05) * var(--glass-toast-leave-scale, 1.03));
  transition: opacity var(--glass-toast-leave, .15s) ease-out, scale var(--glass-toast-leave, .15s) ease-out, translate .3s cubic-bezier(.32,.72,0,1);
}
[data-glass-toast][data-ending-style][data-swipe-direction="left"] {
  translate: -110% var(--y, 0px);
}
[data-glass-toast][data-ending-style][data-swipe-direction="right"] {
  translate: 110% var(--y, 0px);
}
[data-glass-toast][data-ending-style][data-swipe-direction="up"] {
  translate: 0 calc(var(--y, 0px) - 100%);
}
[data-glass-toast][data-ending-style][data-swipe-direction="down"] {
  translate: 0 calc(var(--y, 0px) + 100%);
}
[data-glass-toast]:not([data-front]) [data-glass-toast-inner] {
  opacity: var(--glass-toast-open, 0);
  transition-delay: calc((1 - var(--glass-toast-open, 0)) * 300ms);
}
[data-glass-toast][data-ending-style] [data-glass-toast-inner] {
  filter: blur(var(--glass-toast-leave-blur, 10px));
  transition: filter var(--glass-toast-leave, .15s) linear(0.2, 0.55, 0.8, 0.93, 1);
}
[data-glass-toast]:not([data-front]) [data-glass-toast-corner] {
  visibility: var(--glass-toast-behind, hidden);
}
[data-glass-toast][data-ending-style] [data-glass-toast-corner] {
  visibility: hidden !important;
}
[data-glass-toast][data-glass-tone="dark"] {
  color: #ffffff;
}
[data-glass-toast][data-glass-tone="light"] {
  color: #171717;
}
[data-glass-toast][data-glass-tone="dark"] [data-glass-toast-action] {
  background-color: rgba(255, 255, 255, 0.14);
}
[data-glass-toast][data-glass-tone="dark"] [data-glass-toast-action]:hover {
  background-color: rgba(255, 255, 255, 0.22);
}
[data-glass-toast][data-glass-tone="light"] [data-glass-toast-action] {
  background-color: rgba(0, 0, 0, 0.08);
}
[data-glass-toast][data-glass-tone="light"] [data-glass-toast-action]:hover {
  background-color: rgba(0, 0, 0, 0.14);
}
[data-glass-toast][data-glass-tone="dark"] [data-glass-toast-corner] {
  background-color: #262626;
  color: #d4d4d4;
  box-shadow: 0 0 0 0.5px rgba(255,255,255,0.2), 0 2px 6px rgba(0,0,0,0.3);
}
[data-glass-toast][data-glass-tone="dark"] [data-glass-toast-corner]:hover {
  color: #ffffff;
}
@media (prefers-reduced-motion: reduce) {
  [data-glass-toast],
  [data-glass-toast][data-arriving],
  [data-glass-toast][data-ending-style],
  [data-glass-toast][data-ending-style] [data-glass-toast-inner] {
    transition: opacity .15s ease-out !important;
    filter: none !important;
  }
}
`

const FALLBACK =
  'border border-black/[0.08] bg-white/60 text-neutral-900 backdrop-blur-[10.25px] backdrop-saturate-150 dark:border-white/[0.08] dark:bg-black/60 dark:text-white'

const BUTTON =
  'inline-flex h-8 shrink-0 cursor-pointer items-center justify-center rounded-full px-3 text-[13px] font-medium whitespace-nowrap outline-none transition-[background-color,opacity,scale] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3291FF] active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40 aria-disabled:opacity-40 motion-reduce:active:scale-100'

type GlassCtx = {
  tint: number
  blur: number
  side: 'top' | 'bottom'
  gather: boolean
  optics: GlassOptics
  moved: (host: HTMLElement | null) => void
  toaster: GlassToasterApi
  regionRef: React.MutableRefObject<HTMLDivElement | null>
  reportHeight: (id: string, height: number) => void
}

const GlassContext = createContext<GlassCtx | null>(null)

type ItemCtx = {
  item: GlassToastData
  index: number
  offset: number
  height: number
  frontHeight: number
  isFront: boolean
}

const ToastItemContext = createContext<ItemCtx | null>(null)

function useFollow() {
  const hosts = useRef(new Set<HTMLElement>())
  const placed = useRef(new WeakMap<HTMLElement, string>())
  const state = useRef({ running: false, still: 0, release: null as (() => void) | null })
  useEffect(() => () => state.current.release?.(), [])
  return useCallback((host: HTMLElement | null) => {
    if (host) hosts.current.add(host)
    const s = state.current
    s.still = 0
    if (s.running) return
    const engine = getGlassEngine()
    if (!engine) return
    s.running = true
    s.release = engine.drive((dt) => {
      let moved = false
      for (const el of hosts.current) {
        if (!el.isConnected) {
          hosts.current.delete(el)
          continue
        }
        const box = el.getBoundingClientRect()
        const at = `${box.left.toFixed(2)}|${box.top.toFixed(2)}|${box.width.toFixed(2)}|${box.height.toFixed(2)}`
        if (at === placed.current.get(el)) continue
        placed.current.set(el, at)
        el.dispatchEvent(new Event('glass-measure'))
        moved = true
      }
      s.still = moved ? 0 : s.still + dt
      s.running = s.still < 0.25
      return s.running
    })
  }, [])
}

type Stand = { toaster: GlassToasterApi; place: string }
const stands = new Set<Stand>()
function useOneStand(toaster: GlassToasterApi, place: string) {
  useEffect(() => {
    const stand: Stand = { toaster, place }
    stands.add(stand)
    let seen = new Set(toaster.toasts().map((item) => item.id))
    const stop = toaster.subscribe(() => {
      const ids = toaster.toasts().map((item) => item.id)
      const arrived = ids.some((id) => !seen.has(id))
      seen = new Set(ids)
      if (!arrived) return
      for (const other of stands) {
        if (other.place !== place && other.toaster !== toaster && other.toaster.toasts().length) other.toaster.dismiss()
      }
    })
    return () => {
      stop()
      stands.delete(stand)
    }
  }, [toaster, place])
}

/**
 * The stack of Liquid Glass toasts. Place it once near the root of your app;
 * `toast()` then shows a toast from anywhere.
 */
export function GlassToaster({
  children,
  gather = true,
  offset = 16,
  title,
  labels,
  tint = TINT,
  blur = BLUR,
  optics,
  className = '',
  side = 'top',
  align = 'end',
  maxVisible = 5,
  expanded = false,
  toaster = pageToaster,
  zIndex = 220,
  'aria-label': ariaLabel = 'Notifications',
}: GlassToasterProps) {
  useLayoutEffect(() => {
    ensureHeadStyle('liquid-glass-toast', GLASS_TOAST_CSS)
  }, [])

  const moved = useFollow()
  useOneStand(toaster, `${side} ${align}`)

  const items = useSyncExternalStore(toaster.subscribe, toaster.toasts, toaster.toasts)
  const visible = useMemo(() => items.slice(0, Math.max(1, maxVisible)), [items, maxVisible])

  const [listed, setListed] = useState(false)
  const [heights, setHeights] = useState<Record<string, number>>({})
  const regionRef = useRef<HTMLDivElement | null>(null)
  const down = useRef({ x: 0, y: 0 })

  const stayingItems = useMemo(() => visible.filter((t) => !t.ending), [visible])
  const count = visible.length
  const staying = stayingItems.length
  const open = expanded || (listed && count > 1)

  const reportHeight = useCallback((id: string, h: number) => {
    if (h <= 0) return
    setHeights((prev) => (prev[id] === h ? prev : { ...prev, [id]: h }))
  }, [])

  // Collapse list automatically when fewer than 2 toasts remain
  useEffect(() => {
    if (count < 2) setListed(false)
  }, [count])

  // Pause timers while expanded as a list
  useEffect(() => {
    if (open) toaster.setPaused(true)
    else toaster.setPaused(false)
  }, [open, toaster])

  // Keep header mounted briefly while fading out
  const [kept, setKept] = useState(false)
  useEffect(() => {
    if (count > 1) return void setKept(true)
    const timer = window.setTimeout(() => setKept(false), 320)
    return () => clearTimeout(timer)
  }, [count])

  // Keyboard shortcuts: Escape folds open list (or dismisses front toast if focused inside), F6 focuses region
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F6' && visible.length > 0) {
        e.preventDefault()
        regionRef.current?.querySelector<HTMLElement>('[data-glass-toast]')?.focus()
      } else if (e.key === 'Escape' && listed && !expanded) {
        setListed(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [visible.length, listed, expanded])

  // Compute per-toast index, cumulative offset, stack height, and front height
  const layout = useMemo(() => {
    const map = new Map<string, { index: number; offset: number; height: number; isFront: boolean }>()
    let activeIdx = 0
    let accOffset = 0
    let frontHeight = 0

    for (const item of visible) {
      const h = heights[item.id] ?? 60
      if (!item.ending) {
        if (activeIdx === 0) frontHeight = h
        map.set(item.id, { index: activeIdx, offset: accOffset, height: h, isFront: activeIdx === 0 })
        accOffset += h
        activeIdx += 1
      } else {
        // Leaving toast retains its last approximate slot; GlassToast MutationObserver locks exact CSS vars
        map.set(item.id, { index: activeIdx, offset: accOffset, height: h, isFront: activeIdx === 0 && staying === 0 })
      }
    }
    if (frontHeight === 0 && visible[0]) {
      frontHeight = heights[visible[0].id] ?? 60
    }
    return { map, stackHeight: accOffset, frontHeight, activeCount: activeIdx }
  }, [visible, heights, staying])

  const held = useRef({ stack: 0, count: 1 })
  if (staying > 1 && layout.stackHeight > 0) {
    held.current = { stack: layout.stackHeight, count: staying }
  }

  const glass = useMemo<GlassCtx>(
    () => ({
      tint,
      blur,
      side,
      gather,
      moved,
      toaster,
      regionRef,
      reportHeight,
      optics: {
        ...OPTICS,
        ...optics,
        dark: {
          ...DARK,
          ...(optics?.borderColor ? { borderColor: optics.borderColor } : null),
          ...(optics?.borderAlpha !== undefined ? { borderAlpha: optics.borderAlpha } : null),
          ...optics?.dark,
        },
      },
    }),
    [tint, blur, side, gather, moved, toaster, reportHeight, optics],
  )

  const press = (event: MouseEvent<HTMLElement>) => {
    if (open || count < 2) return
    if ((event.target as Element).closest('button, a, input, textarea, select')) return
    if (Math.hypot(event.clientX - down.current.x, event.clientY - down.current.y) > 6) return
    setListed(true)
  }

  const focus = (event: FocusEvent<HTMLElement>) => {
    if (!open && count > 1 && event.target.matches(':focus-visible')) setListed(true)
  }

  const head = open && count > 1
  const headed = head && staying > 1
  const lift =
    side === 'bottom'
      ? headed
        ? `calc(-1 * (var(--toast-stack-height, 0px) + (var(--toast-count, 1) - 1) * ${GAP}px + ${HEAD - ROW}px))`
        : `${-(held.current.stack + (held.current.count - 1) * GAP + HEAD - ROW)}px`
      : undefined

  const edge = `${Math.max(0, offset)}px`
  const place: Record<string, string | number> = {
    zIndex,
    [side]:
      side === 'top'
        ? `calc(env(safe-area-inset-top, 0px) + ${edge})`
        : `calc(env(safe-area-inset-bottom, 0px) + ${edge})`,
    ...(align === 'center'
      ? { left: '50%', translate: '-50% 0' }
      : align === 'start'
        ? { insetInlineStart: `calc(env(safe-area-inset-left, 0px) + ${edge})` }
        : { insetInlineEnd: `calc(env(safe-area-inset-right, 0px) + ${edge})` }),
    '--toast-count': Math.max(1, layout.activeCount),
    '--toast-stack-height': `${layout.stackHeight}px`,
    '--toast-front-height': `${layout.frontHeight}px`,
    '--glass-toast-gap': `${GAP}px`,
    '--glass-toast-open': open ? 1 : 0,
    '--glass-toast-head': head ? `${HEAD}px` : '0px',
    '--glass-toast-behind': open ? 'visible' : 'hidden',
  }

  if (count === 0 && !kept) return null

  return (
    <GlassContext.Provider value={glass}>
      <div
        ref={regionRef}
        role="region"
        aria-label={ariaLabel}
        aria-live="polite"
        data-slot="toast-region"
        data-glass-skip=""
        data-listed={open ? '' : undefined}
        style={place as CSSProperties}
        onPointerEnter={() => toaster.setPaused(true)}
        onPointerLeave={() => {
          if (!open) toaster.setPaused(false)
        }}
        onPointerDown={(event: ReactPointerEvent<HTMLElement>) => {
          down.current = { x: event.clientX, y: event.clientY }
        }}
        onClick={press}
        onFocus={focus}
        className={`group/toaster w-[min(22.5rem,calc(100vw-2rem))] no-print ${className}`}
      >
        <div data-slot="toast-list">
          {visible.map((item) => {
            const m = layout.map.get(item.id) ?? { index: 0, offset: 0, height: 60, isFront: true }
            const ctx: ItemCtx = {
              item,
              index: m.index,
              offset: m.offset,
              height: m.height,
              frontHeight: layout.frontHeight,
              isFront: m.isFront,
            }
            return (
              <ToastItemContext.Provider key={item.id} value={ctx}>
                {children ? (
                  children(item)
                ) : (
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
                )}
              </ToastItemContext.Provider>
            )
          })}
        </div>

        {(count > 1 || kept) && (
          <ToastHead
            shown={headed}
            side={side}
            lift={lift}
            title={title}
            less={expanded ? undefined : (labels?.less ?? 'Show less')}
            clear={labels?.clear ?? 'Clear'}
            moved={moved}
            onLess={() => setListed(false)}
            onClear={() => toaster.dismiss()}
          />
        )}
      </div>
    </GlassContext.Provider>
  )
}

const Reaching = createContext(false)
function Face({ word, at, children }: { word: string; at: 'rest' | 'reach'; children: ReactNode }) {
  return (
    <GlassReveal word={word} shown={useContext(Reaching) === (at === 'reach')}>
      {children}
    </GlassReveal>
  )
}

function ToastHead({
  shown,
  side,
  lift,
  title,
  less,
  clear,
  moved,
  onLess,
  onClear,
}: {
  shown: boolean
  side: 'top' | 'bottom'
  lift?: string
  title: ReactNode
  less?: string
  clear: string
  moved: (host: HTMLElement | null) => void
  onLess: () => void
  onClear: () => void
}) {
  const row = useRef<HTMLDivElement>(null)
  const glass = useContext(GlassContext)
  const blur = glass?.blur ?? BLUR
  const reach = Math.max(0, HAZE.x)
  const [cut, setCut] = useState({ left: 0, right: 0 })

  useLayoutEffect(() => {
    const el = row.current
    if (!el) return
    const measure = () => {
      const box = el.getBoundingClientRect()
      const left = Math.max(0, Math.ceil(reach - box.left))
      const right = Math.max(0, Math.ceil(reach - (document.documentElement.clientWidth - box.right)))
      setCut((was) => (was.left === left && was.right === right ? was : { left, right }))
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [reach])

  const haze = hazeLayers(blur, cut)
  const [clearing, setClearing] = useState(false)

  useEffect(() => {
    const el = row.current
    if (!el) return
    const follow = () => el.querySelectorAll<HTMLElement>('[data-glass-host]').forEach(moved)
    follow()
    el.addEventListener('transitionrun', follow)
    return () => el.removeEventListener('transitionrun', follow)
  }, [moved])

  useEffect(() => {
    if (!shown) setClearing(false)
  }, [shown])

  const icon = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2.5,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
    className: 'pointer-events-none size-3',
  } as const
  const pill = `!gap-0 transition-[padding] ${GLASS_REVEAL}`
  const fade = `transition-opacity duration-300 ease-out ${shown ? 'opacity-100' : 'opacity-0'}`

  return (
    <div
      ref={row}
      aria-hidden={!shown || undefined}
      className={`absolute inset-x-0 h-11 transition-[translate] duration-300 ease-out motion-reduce:transition-none ${side === 'top' ? 'top-0' : 'bottom-0'} ${shown ? 'pointer-events-auto' : `pointer-events-none ${lift ? '' : 'translate-y-2'}`}`}
      style={lift ? { translate: `0 calc(${lift} + ${shown ? 0 : 8}px)` } : undefined}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute"
        style={{ top: -HAZE.top, bottom: -HAZE.bottom, left: cut.left - reach, right: cut.right - reach }}
      >
        {haze.map((layer, i) => (
          <span
            key={i}
            className={`absolute inset-0 ${fade}`}
            style={{
              backdropFilter: layer.blur,
              WebkitBackdropFilter: layer.blur,
              maskImage: layer.mask,
              WebkitMaskImage: layer.mask,
              maskComposite: 'intersect',
              WebkitMaskComposite: 'source-in',
            }}
          />
        ))}
      </span>
      <div className={`relative flex h-full items-center gap-2 pr-1.5 pl-4 text-neutral-900 dark:text-white ${fade}`}>
        <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{title}</span>
        <Reaching.Provider value={clearing}>
          {less !== undefined && (
            <GlassButton
              size="sm"
              tint={1}
              pull={false}
              aria-label={less}
              onClick={onLess}
              className={`${pill} ${clearing ? '!px-2.5' : '!px-3.5'}`}
            >
              <Face word={less} at="rest">
                <svg {...icon}>
                  <path d={side === 'top' ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} />
                </svg>
              </Face>
            </GlassButton>
          )}
          <GlassButton
            size="sm"
            tint={1}
            pull={false}
            aria-label={clear}
            onClick={onClear}
            onPointerEnter={() => setClearing(true)}
            onPointerLeave={() => setClearing(false)}
            onFocus={(event: FocusEvent<HTMLElement>) => event.target.matches(':focus-visible') && setClearing(true)}
            onBlur={() => setClearing(false)}
            className={`${pill} ${clearing ? '!px-3.5' : '!px-2.5'}`}
          >
            <Face word={clear} at="reach">
              <svg {...icon}>
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </Face>
          </GlassButton>
        </Reaching.Provider>
      </div>
    </div>
  )
}

/** One toast: a pane of liquid glass in the stack. Inside a `GlassToaster` only. */
export function GlassToast({ children, icon, className = '', ...rest }: GlassToastProps) {
  const glass = useContext(GlassContext)
  const ctx = useContext(ToastItemContext)
  if (!glass || !ctx) throw new Error('GlassToast must be used inside <GlassToaster>.')

  const { item, index, offset, height, frontHeight, isFront } = ctx
  const hostRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const [starting, setStarting] = useState(true)
  const [arriving, setArriving] = useState(true)
  const [swiping, setSwiping] = useState(false)
  const [swipeDelta, setSwipeDelta] = useState({ x: 0, y: 0 })
  const swipeRef = useRef<{ active: boolean; pointerId: number; x0: number; y0: number; t0: number; axis: 'x' | 'y' | null }>({
    active: false,
    pointerId: -1,
    x0: 0,
    y0: 0,
    t0: 0,
    axis: null,
  })

  const { side, gather, moved, regionRef, reportHeight, toaster } = glass

  // Measure content height continuously so stack offsets & transitions stay exact
  useLayoutEffect(() => {
    const el = innerRef.current
    if (!el) return
    const measure = () => {
      const h = Math.ceil(el.scrollHeight)
      if (h > 0) reportHeight(item.id, h)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [item.id, reportHeight])

  // Clear `data-starting-style` on the next animation frame so the arrive spring runs cleanly
  useEffect(() => {
    const raf1 = requestAnimationFrame(() => {
      setStarting(false)
    })
    return () => cancelAnimationFrame(raf1)
  }, [])

  // Arrival spring CSS variables, page gather/ripple, leaving-position freeze, and glass follow
  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    moved(host)
    const follow = () => moved(host)
    const drag = (event: PointerEvent) => event.buttons && moved(host)
    host.addEventListener('transitionrun', follow)
    host.addEventListener('pointerdown', follow)
    host.addEventListener('pointermove', drag)

    const region = regionRef.current
    let stood = { index: '', offset: '', count: '', stack: '' }
    let frame = 0
    const remember = () => {
      frame = 0
      if (host.hasAttribute('data-ending-style')) return
      stood = {
        index: host.style.getPropertyValue('--toast-index'),
        offset: host.style.getPropertyValue('--toast-offset'),
        count: region?.style.getPropertyValue('--toast-count') ?? '',
        stack: region?.style.getPropertyValue('--toast-stack-height') ?? '',
      }
    }
    const watch = new MutationObserver(() => {
      if (!host.hasAttribute('data-ending-style')) return void (frame ||= requestAnimationFrame(remember))
      if (!stood.index || host.style.getPropertyValue('--glass-toast-index')) return
      host.style.setProperty('--glass-toast-index', stood.index)
      host.style.setProperty('--glass-toast-offset', stood.offset || '0px')
      if (stood.count) host.style.setProperty('--glass-toast-count', stood.count)
      if (stood.stack) host.style.setProperty('--glass-toast-stack', stood.stack)
    })
    watch.observe(host, { attributes: true, attributeFilter: ['style', 'data-ending-style'] })
    if (region) watch.observe(region, { attributes: true, attributeFilter: ['style'] })
    remember()

    const met = gather && !!region && isFront && !item.ending && canGather()
    const begin = window.setTimeout(() => {
      if (!met || !region || !host.isConnected || host.hasAttribute('data-ending-style')) return
      const box = region.getBoundingClientRect()
      const h = host.offsetHeight || 60
      const behind = Math.max(0, (Number(region.style.getPropertyValue('--toast-count')) || 1) - 1)
      const y =
        side === 'top'
          ? box.top + h / 2
          : region.hasAttribute('data-listed')
            ? box.top + HEAD + h / 2
            : box.bottom - behind * 10 - h / 2
      gatherPage({ x: box.left + box.width / 2, y }, { skip: (el) => el === region, haze: ARRIVE.haze })
    }, LEAD)

    const wait = met ? LEAD + Math.round(GATHER.in * ARRIVE.wait) : 0
    const spring = springEasing(ARRIVE)
    host.style.setProperty('--glass-toast-wait', `${wait}ms`)
    host.style.setProperty('--glass-toast-from', String(ARRIVE.from))
    host.style.setProperty('--glass-toast-time', `${spring.time.toFixed(3)}s`)
    host.style.setProperty('--glass-toast-spring', spring.easing)
    host.style.setProperty('--glass-toast-leave', `${LEAVE.time}s`)
    host.style.setProperty('--glass-toast-leave-blur', `${LEAVE.blur}px`)
    host.style.setProperty('--glass-toast-leave-scale', String(LEAVE.scale))

    const timer = window.setTimeout(() => setArriving(false), wait + spring.time * 1000 + 50)
    return () => {
      clearTimeout(timer)
      clearTimeout(begin)
      cancelAnimationFrame(frame)
      watch.disconnect()
      host.removeEventListener('transitionrun', follow)
      host.removeEventListener('pointerdown', follow)
      host.removeEventListener('pointermove', drag)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Swipe-to-dismiss pointer handlers
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || item.ending) return
    if ((e.target as Element).closest('button, a, input, textarea, select')) return
    swipeRef.current = { active: true, pointerId: e.pointerId, x0: e.clientX, y0: e.clientY, t0: performance.now(), axis: null }
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = swipeRef.current
    if (!s.active || e.pointerId !== s.pointerId) return
    const dx = e.clientX - s.x0
    const dy = e.clientY - s.y0
    if (!s.axis) {
      if (Math.hypot(dx, dy) < 8) return
      s.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y'
      setSwiping(true)
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {
        // ignore
      }
    }
    if (s.axis === 'x') {
      setSwipeDelta({ x: dx, y: 0 })
    } else {
      // Allow dragging outwards toward screen edge; damp inward drags
      const outward = side === 'top' ? dy < 0 : dy > 0
      setSwipeDelta({ x: 0, y: outward ? dy : dy * 0.25 })
    }
    moved(hostRef.current)
  }

  const endSwipe = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = swipeRef.current
    if (!s.active || e.pointerId !== s.pointerId) return
    s.active = false
    if (!s.axis) return
    const dx = e.clientX - s.x0
    const dy = e.clientY - s.y0
    const dt = Math.max(1, performance.now() - s.t0)
    const vx = Math.abs(dx) / dt
    const vy = Math.abs(dy) / dt

    let dir: GlassSwipeDirection | null = null
    if (s.axis === 'x' && (Math.abs(dx) > 72 || vx > 0.45)) {
      dir = dx >= 0 ? 'right' : 'left'
    } else if (s.axis === 'y') {
      if (side === 'top' && (dy < -44 || (dy < -16 && vy > 0.35))) dir = 'up'
      if (side === 'bottom' && (dy > 44 || (dy > 16 && vy > 0.35))) dir = 'down'
    }
    setSwiping(false)
    if (dir) {
      toaster.dismiss(item.id, dir)
    } else {
      setSwipeDelta({ x: 0, y: 0 })
      moved(hostRef.current)
    }
  }

  const corners = /(^|\s)!?rounded-/.test(className) ? '' : 'rounded-[22px]'
  const itemStyle: Record<string, string | number> = {
    '--toast-index': index,
    '--toast-offset': `${offset}px`,
    '--toast-height': `${height}px`,
    '--toast-front-height': `${frontHeight}px`,
    '--toast-swipe-x': `${swipeDelta.x}px`,
    '--toast-swipe-y': `${swipeDelta.y}px`,
  }

  return (
    <div
      ref={hostRef}
      role="status"
      tabIndex={0}
      data-glass-host=""
      data-glass-toast=""
      data-side={side}
      data-type={item.type}
      data-front={isFront ? '' : undefined}
      data-starting-style={starting ? '' : undefined}
      data-arriving={arriving ? '' : undefined}
      data-ending-style={item.ending ? '' : undefined}
      data-swiping={swiping ? '' : undefined}
      data-swipe-direction={item.swipeDirection}
      style={itemStyle as CSSProperties}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endSwipe}
      onPointerCancel={endSwipe}
      className={`group/toast ${corners} ${FALLBACK} text-sm outline-none select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3291FF] ${className}`}
      {...rest}
    >
      {/* The glass layer must be the host's first child. */}
      <GlassLayer
        material="clear"
        tint={glass.tint}
        blur={glass.blur}
        swell={false}
        slack={SLACK}
        optics={glass.optics}
      />
      {/* A soft shadow under the glass: the toast stands off the page. */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[0_10px_30px_rgb(0_0_0/0.12)]"
        style={{ zIndex: -2 }}
      />
      <div
        ref={innerRef}
        data-glass-toast-inner=""
        className="flex items-center gap-3 overflow-hidden rounded-[inherit] py-3 pr-3 pl-4 transition-opacity duration-200"
      >
        <ToastContent icon={icon}>{children}</ToastContent>
      </div>
      <ToastCorner />
    </div>
  )
}

function ToastContent({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  const ctx = useContext(ToastItemContext)
  const resolvedIcon = icon !== undefined ? icon : ctx?.item.icon
  return (
    <>
      {resolvedIcon === undefined ? <TypeIcon type={ctx?.item.type ?? 'default'} /> : resolvedIcon}
      {children ?? (
        <>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5 py-0.5">
            <GlassToastTitle />
            <GlassToastDescription />
          </div>
          <GlassToastAction />
        </>
      )}
    </>
  )
}

/** The toast's title (`div`); renders `item.title` when given no children. */
export function GlassToastTitle({
  className = '',
  children,
  ...rest
}: { className?: string } & HTMLAttributes<HTMLDivElement>) {
  const ctx = useContext(ToastItemContext)
  const content = children ?? ctx?.item.title
  if (!content) return null
  return (
    <div className={`leading-snug font-semibold text-[13.5px] ${className}`} {...rest}>
      {content}
    </div>
  )
}

/** More detail under the title (`div`); renders `item.description` when given no children. */
export function GlassToastDescription({
  className = '',
  children,
  ...rest
}: { className?: string } & HTMLAttributes<HTMLDivElement>) {
  const ctx = useContext(ToastItemContext)
  const content = children ?? ctx?.item.description
  if (!content) return null
  return (
    <div className={`leading-snug text-xs opacity-70 ${className}`} {...rest}>
      {content}
    </div>
  )
}

/**
 * The toast's action pill (e.g. Undo / Open folder). Supports `onAction`, `onClick`, or `href`.
 * Returning a Promise keeps the toast open and the button pending until it settles.
 */
export function GlassToastAction({
  className = '',
  children,
  onClick,
  ...rest
}: { className?: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  const glass = useContext(GlassContext)
  const ctx = useContext(ToastItemContext)
  const [pending, setPending] = useState(false)
  const action = ctx?.item.action
  const content = children ?? action?.label
  if (!content) return null

  if (action?.href) {
    return (
      <a
        href={action.href}
        data-glass-pick=""
        data-glass-toast-action=""
        className={`${BUTTON} bg-black/[0.08] hover:bg-black/[0.14] dark:bg-white/[0.14] dark:hover:bg-white/[0.22] ${className}`}
        {...(rest as unknown as AnchorHTMLAttributes<HTMLAnchorElement>)}
      >
        {content}
      </a>
    )
  }

  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    if (pending) return
    onClick?.(e)
    const handler = action?.onAction ?? action?.onClick
    if (!handler) {
      if (ctx) glass?.toaster.dismiss(ctx.item.id)
      return
    }
    const res = handler()
    if (res && typeof (res as Promise<unknown>).then === 'function') {
      setPending(true)
      glass?.toaster.setPaused(true)
      ;(res as Promise<unknown>)
        .finally(() => {
          setPending(false)
          glass?.toaster.setPaused(false)
          if (ctx) glass?.toaster.dismiss(ctx.item.id)
        })
    } else if (ctx) {
      glass?.toaster.dismiss(ctx.item.id)
    }
  }

  return (
    <button
      type="button"
      data-glass-pick=""
      data-glass-toast-action=""
      disabled={pending || rest.disabled}
      aria-busy={pending || undefined}
      onClick={handleClick}
      className={`${BUTTON} bg-black/[0.08] hover:bg-black/[0.14] dark:bg-white/[0.14] dark:hover:bg-white/[0.22] ${className}`}
      {...rest}
    >
      {content}
    </button>
  )
}

/** A plain-text button that closes the toast (Dismiss, Cancel). */
export function GlassToastClose({
  className = '',
  children,
  action,
  onClick,
  ...rest
}: {
  className?: string
  action?: () => void | Promise<unknown>
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  const glass = useContext(GlassContext)
  const ctx = useContext(ToastItemContext)
  const [pending, setPending] = useState(false)

  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    if (pending) return
    onClick?.(e)
    if (!action) {
      if (ctx) glass?.toaster.dismiss(ctx.item.id)
      return
    }
    const res = action()
    if (res && typeof (res as Promise<unknown>).then === 'function') {
      setPending(true)
      ;(res as Promise<unknown>).finally(() => {
        setPending(false)
        if (ctx) glass?.toaster.dismiss(ctx.item.id)
      })
    } else if (ctx) {
      glass?.toaster.dismiss(ctx.item.id)
    }
  }

  return (
    <button
      type="button"
      data-glass-pick=""
      disabled={pending || rest.disabled}
      onClick={handleClick}
      className={`${BUTTON} -mx-1.5 px-2.5 opacity-70 hover:opacity-100 ${className}`}
      {...rest}
    >
      {children}
    </button>
  )
}

function ToastCorner() {
  const glass = useContext(GlassContext)
  const ctx = useContext(ToastItemContext)
  return (
    <button
      type="button"
      aria-label="Close"
      data-glass-toast-corner=""
      onClick={(e) => {
        e.stopPropagation()
        if (ctx) glass?.toaster.dismiss(ctx.item.id)
      }}
      className="absolute -top-1.5 -left-1.5 z-[2] grid h-[22px] w-[22px] cursor-pointer place-items-center rounded-full bg-white text-neutral-600 opacity-0 shadow-[0_0_0_0.5px_rgb(0_0_0/0.12),0_2px_6px_rgb(0_0_0/0.12)] outline-none transition-[opacity,scale] duration-150 group-hover/toast:opacity-100 group-focus-visible/toast:opacity-100 group-focus-within/toast:opacity-100 hover:text-neutral-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3291FF] active:scale-[0.92] motion-reduce:active:scale-100 [@media(hover:none)]:opacity-100"
    >
      <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.75} strokeLinecap="round" className="pointer-events-none size-2.5">
        <path d="M6 6l12 12M18 6L6 18" />
      </svg>
    </button>
  )
}

function TypeIcon({ type }: { type: GlassToastData['type'] }) {
  if (type === 'default') return null
  const cls = 'size-5 shrink-0'
  const stroke = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
  } as const

  if (type === 'success') {
    return (
      <svg {...stroke} className={cls}>
        <circle cx="12" cy="12" r="9" opacity="0.35" />
        <path data-glass-draw="" d="M8 12.5l2.75 2.75L16 9.5" />
      </svg>
    )
  }
  if (type === 'info') {
    return (
      <svg {...stroke} className={cls}>
        <circle cx="12" cy="12" r="9" opacity="0.35" />
        <path d="M12 11v5.5M12 7.75v.01" />
      </svg>
    )
  }
  if (type === 'warning') {
    return (
      <svg {...stroke} className={cls}>
        <path d="M12 4.5l8.5 14.5h-17z" opacity="0.35" />
        <path d="M12 10.5v3.75M12 16.9v.01" />
      </svg>
    )
  }
  if (type === 'error') {
    return (
      <svg {...stroke} className={cls}>
        <circle cx="12" cy="12" r="9" opacity="0.35" />
        <path d="M9 9l6 6M15 9l-6 6" />
      </svg>
    )
  }
  return (
    <svg {...stroke} data-glass-spin="" className={cls}>
      <circle cx="12" cy="12" r="9" opacity="0.2" />
      <path d="M21 12a9 9 0 0 0-9-9" />
    </svg>
  )
}

export default GlassToaster
