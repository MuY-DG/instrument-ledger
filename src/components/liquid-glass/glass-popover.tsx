'use client'

// GlassPopover — a small surface its button unfolds into, right where the button is.
// Adapted from liquidglass.onemorethink.dev (MIT — https://github.com/bilalgursen/liquid-glass)
// to run natively on React 18 + Tailwind v3 without requiring `@ui-sdk/react`.

import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type HTMLAttributes,
  type MutableRefObject,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'

import type { GlassTempo } from './engine'
import {
  GlassPopupAnchor,
  GlassPopupContext,
  GlassPopupSurface,
  OVER_CENTER,
  OVER_EDGE,
  spellLabel,
  useGlassPopup,
} from './glass-popup'

type PopoverStateContextValue = {
  open: boolean
  setOpen: (next: boolean) => void
  triggerRef: MutableRefObject<HTMLButtonElement | null>
  contentRef: MutableRefObject<HTMLDivElement | null>
  contentId: string
  titleId: string
  descriptionId: string
}

const PopoverStateContext = createContext<PopoverStateContextValue | null>(null)

function mergeRefs<T>(...refs: Array<React.Ref<T> | undefined>) {
  return (node: T | null) => {
    for (const ref of refs) {
      if (!ref) continue
      if (typeof ref === 'function') ref(node)
      else (ref as MutableRefObject<T | null>).current = node
    }
  }
}

export type GlassPopoverProps = {
  children?: ReactNode
  /** Controlled open state. */
  open?: boolean
  /** Initial open state when uncontrolled. */
  defaultOpen?: boolean
  /** Called whenever open state changes. */
  onOpenChange?: (open: boolean) => void
  /**
   * Which way the popover comes into place. `bottom` (default): the button is thrown up and the
   * popover comes up from below. `top`: the button is thrown down and it comes down from above.
   */
  from?: 'top' | 'bottom'
  /** `quick`: it opens in 250 ms and shuts in 200. Default: the page's tempo or `default`. */
  tempo?: GlassTempo
}

export type GlassPopoverTriggerSize = 'xs' | 'sm' | 'md' | 'lg'

export type GlassPopoverTriggerProps = {
  children?: ReactNode
  /** Trigger button size preset. Default `lg` (`h-12`) matching Liquid Glass docs; use `xs` (`h-7`) in compact titlebars. */
  size?: GlassPopoverTriggerSize
  className?: string
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'className'>

export type GlassPopoverContentProps = {
  children?: ReactNode
  className?: string
  /**
   * Where the popover lies over its button. `center` (default): around it, the button in its
   * middle. `edge`: from the button's own edge, growing away from it (see `side`).
   */
  over?: 'center' | 'edge'
  /** With `over="edge"`: which way the popover grows from its button, down (`bottom`) or up (`top`). It flips when there is no room. */
  side?: 'top' | 'bottom'
  /** Alignment relative to the trigger button. */
  align?: 'start' | 'center' | 'end'
  /** Optional explicit offset from the trigger; omit to let `over="center"` / `over="edge"` overlap the trigger naturally. */
  sideOffset?: number
  /** Stacking layer for the portaled popover. Default `140`. */
  zIndex?: number
} & Omit<HTMLAttributes<HTMLDivElement>, 'children' | 'className'>

export type GlassPopoverCloseProps = {
  /** `quiet`: a soft button in the popover's own tone. `solid`: the main action. */
  variant?: 'quiet' | 'solid'
  /** Set `false` to prevent automatically closing on click (e.g. while keeping a live progress state open). */
  closeOnClick?: boolean
  className?: string
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className'>

const TRIGGER_SIZES: Record<GlassPopoverTriggerSize, string> = {
  xs: 'h-7 gap-1.5 px-2.5 text-[11.5px] [&_svg]:size-3.5',
  sm: 'h-8 gap-1.5 px-3.5 text-[13px] [&_svg]:size-3.5',
  md: 'h-10 gap-2 px-4 text-sm [&_svg]:size-4',
  lg: 'h-12 gap-2 px-5 text-[15px] [&_svg]:size-4',
}

const OVER = {
  center: OVER_CENTER,
  edge: OVER_EDGE,
}

export function GlassPopover({
  children,
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  from = 'bottom',
  tempo,
}: GlassPopoverProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen)
  const isControlled = controlledOpen !== undefined
  const open = isControlled ? controlledOpen : uncontrolledOpen

  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const id = useId()

  const setOpen = useCallback(
    (next: boolean) => {
      if (!isControlled) setUncontrolledOpen(next)
      onOpenChange?.(next)
    },
    [isControlled, onOpenChange],
  )

  const popup = useGlassPopup({ opening: 'morph', from, tempo })

  const stateValue = useMemo<PopoverStateContextValue>(
    () => ({
      open,
      setOpen,
      triggerRef,
      contentRef,
      contentId: `${id}-content`,
      titleId: `${id}-title`,
      descriptionId: `${id}-desc`,
    }),
    [open, setOpen, id],
  )

  return (
    <PopoverStateContext.Provider value={stateValue}>
      <GlassPopupContext.Provider value={popup}>{children}</GlassPopupContext.Provider>
    </PopoverStateContext.Provider>
  )
}

/** The button that unfolds into the popover: Button's glass with its light and shadow. */
export const GlassPopoverTrigger = forwardRef<HTMLButtonElement, GlassPopoverTriggerProps>(
  function GlassPopoverTrigger({ children, size = 'lg', className = '', onClick, type = 'button', disabled, ...rest }, ref) {
    const popup = useContext(GlassPopupContext)
    const state = useContext(PopoverStateContext)

    return (
      <button
        ref={mergeRefs(ref, state?.triggerRef)}
        type={type}
        disabled={disabled}
        data-glass-host=""
        aria-haspopup="dialog"
        aria-expanded={state?.open ? 'true' : 'false'}
        aria-controls={state?.open ? state.contentId : undefined}
        onClick={(event) => {
          onClick?.(event)
          if (event.defaultPrevented || disabled) return
          state?.setOpen(!state.open)
        }}
        className={`inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full border border-black/10 bg-white/60 font-medium whitespace-nowrap text-neutral-900 outline-none select-none focus-visible:ring-2 focus-visible:ring-[#3291FF] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40 dark:border-white/15 dark:bg-white/10 dark:text-white data-[glass-tone=dark]:text-white data-[glass-tone=light]:text-neutral-900 [&_svg]:shrink-0 ${TRIGGER_SIZES[size]} ${className}`}
        {...rest}
      >
        {popup && <GlassPopupAnchor popup={popup} />}
        {/* One element: the label goes as the glass leaves, and its text comes back letter by letter. */}
        <span className="inline-flex items-center gap-[inherit]">{spellLabel(children)}</span>
      </button>
    )
  },
)

/** The popover, around its button (`over="edge"`: from its edge) and centred on it unless `align` says otherwise. */
export const GlassPopoverContent = forwardRef<HTMLDivElement, GlassPopoverContentProps>(
  function GlassPopoverContent(
    {
      children,
      className = '',
      over = 'center',
      side = 'bottom',
      align = 'center',
      sideOffset,
      zIndex = 140,
      style,
      ...rest
    },
    ref,
  ) {
    const popup = useContext(GlassPopupContext)
    const state = useContext(PopoverStateContext)
    const open = state?.open ?? false

    const [mounted, setMounted] = useState(open)
    const [closing, setClosing] = useState(false)
    const [resolvedSide, setResolvedSide] = useState<'top' | 'bottom'>(over === 'center' ? 'bottom' : side)
    const localRef = useRef<HTMLDivElement | null>(null)
    const closeTimerRef = useRef<number | null>(null)

    const clearCloseTimer = useCallback(() => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current)
        closeTimerRef.current = null
      }
    }, [])

    useEffect(() => {
      clearCloseTimer()
      if (open) {
        setMounted(true)
        setClosing(false)
      } else if (mounted) {
        setClosing(true)
        // Safety fallback in case WebGL is disabled, reduced motion is active, or tab is hidden.
        const reduced =
          typeof window !== 'undefined' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches
        const el = localRef.current
        const noWebgl = Boolean(el?.hasAttribute('data-glass-off'))
        const fallbackMs = reduced ? 32 : noWebgl ? 180 : 950
        closeTimerRef.current = window.setTimeout(() => {
          closeTimerRef.current = null
          setMounted(false)
          setClosing(false)
        }, fallbackMs)
      }
      return clearCloseTimer
    }, [open, mounted, clearCloseTimer])

    const updatePosition = useCallback(() => {
      const trigger = state?.triggerRef.current
      const el = localRef.current
      if (!trigger || !el) return

      const anchor = trigger.getBoundingClientRect()
      const vw = window.innerWidth
      const vh = window.innerHeight
      const pad = 8
      const w = el.offsetWidth
      const h = el.offsetHeight
      const offset = sideOffset ?? 0

      let nextSide: 'top' | 'bottom' = over === 'center' ? 'bottom' : side
      if (over === 'edge' && sideOffset === undefined) {
        const spaceBelow = vh - anchor.top - pad
        const spaceAbove = anchor.bottom - pad
        if (nextSide === 'bottom' && h > spaceBelow && spaceAbove > spaceBelow) {
          nextSide = 'top'
        } else if (nextSide === 'top' && h > spaceAbove && spaceBelow > spaceAbove) {
          nextSide = 'bottom'
        }
      } else if (sideOffset !== undefined) {
        const spaceBelow = vh - anchor.bottom - offset - pad
        const spaceAbove = anchor.top - offset - pad
        if (nextSide === 'bottom' && h > spaceBelow && spaceAbove > spaceBelow) {
          nextSide = 'top'
        } else if (nextSide === 'top' && h > spaceAbove && spaceBelow > spaceAbove) {
          nextSide = 'bottom'
        }
      }

      let left: number
      if (align === 'start') left = anchor.left
      else if (align === 'end') left = anchor.right - w
      else left = anchor.left + anchor.width / 2 - w / 2
      left = Math.max(pad, Math.min(vw - w - pad, left))

      let top: number
      if (nextSide === 'bottom') {
        top = anchor.bottom + offset
        // Keep centered popovers within the viewport vertically
        if (over === 'center' && sideOffset === undefined) {
          const visualTop = top - anchor.height * 0.5 - h * 0.5
          if (visualTop < pad) top += pad - visualTop
          else if (visualTop + h > vh - pad) top -= visualTop + h - (vh - pad)
        }
      } else {
        top = anchor.top - h - offset
      }

      el.style.left = `${left.toFixed(1)}px`
      el.style.top = `${top.toFixed(1)}px`
      el.style.setProperty('--anchor-height', `${anchor.height.toFixed(1)}px`)
      setResolvedSide((prev) => (prev === nextSide ? prev : nextSide))
    }, [align, over, side, sideOffset, state?.triggerRef])

    useLayoutEffect(() => {
      if (!mounted) return
      updatePosition()
    }, [mounted, open, updatePosition])

    useEffect(() => {
      if (!mounted) return
      const el = localRef.current
      const onRelayout = () => updatePosition()
      window.addEventListener('resize', onRelayout, { passive: true })
      window.addEventListener('scroll', onRelayout, { capture: true, passive: true })
      const ro = el ? new ResizeObserver(onRelayout) : null
      if (el && ro) ro.observe(el)
      return () => {
        window.removeEventListener('resize', onRelayout)
        window.removeEventListener('scroll', onRelayout, { capture: true })
        ro?.disconnect()
      }
    }, [mounted, updatePosition])

    // Dismiss on Escape or outside pointerdown while open
    useEffect(() => {
      if (!open || !state) return
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          state.setOpen(false)
          state.triggerRef.current?.focus({ preventScroll: true })
        }
      }
      const onPointerDown = (event: PointerEvent) => {
        const target = event.target as Node | null
        if (!target) return
        if (state.contentRef.current?.contains(target)) return
        if (state.triggerRef.current?.contains(target)) return
        state.setOpen(false)
      }
      document.addEventListener('keydown', onKeyDown, true)
      document.addEventListener('pointerdown', onPointerDown, true)
      return () => {
        document.removeEventListener('keydown', onKeyDown, true)
        document.removeEventListener('pointerdown', onPointerDown, true)
      }
    }, [open, state])

    // Complete unmount the exact frame glass-popup finishes its morph-back animation (`data-glass-hold`)
    useEffect(() => {
      if (!closing || !mounted) return
      const el = localRef.current
      if (!el) return
      const finishClose = () => {
        clearCloseTimer()
        setMounted(false)
        setClosing(false)
      }
      const onAnimDone = (event: AnimationEvent) => {
        if (event.target instanceof HTMLElement && event.target.hasAttribute('data-glass-hold')) {
          finishClose()
        }
      }
      el.addEventListener('animationend', onAnimDone)
      el.addEventListener('animationcancel', onAnimDone)
      return () => {
        el.removeEventListener('animationend', onAnimDone)
        el.removeEventListener('animationcancel', onAnimDone)
      }
    }, [closing, mounted, clearCloseTimer])

    if (!mounted || typeof document === 'undefined') return null

    return createPortal(
      <div
        ref={mergeRefs(ref, localRef, state?.contentRef)}
        id={state?.contentId}
        role="dialog"
        aria-labelledby={state?.titleId}
        aria-describedby={state?.descriptionId}
        data-glass-popup=""
        data-glass-skip=""
        data-side={resolvedSide}
        data-open={open ? '' : undefined}
        data-closed={closing ? '' : undefined}
        data-ending-style={closing ? '' : undefined}
        data-tauri-drag-region="false"
        style={{
          position: 'fixed',
          zIndex,
          ...style,
        }}
        className={`group/glass w-72 max-w-[calc(100vw-1rem)] rounded-[26px] p-4 text-[14px] text-neutral-900 outline-none data-[glass-tone=dark]:text-white data-[glass-tone=light]:text-neutral-900 ${sideOffset === undefined ? OVER[over] : ''} ${className}`}
        {...rest}
      >
        {popup && <GlassPopupSurface popup={popup} />}
        {/* A group or a menu of your own inside the popover is not this popover's anchor. */}
        <GlassPopupContext.Provider value={null}>
          <div data-glass-list="" className="flex flex-col gap-3">
            {children}
          </div>
        </GlassPopupContext.Provider>
      </div>,
      document.body,
    )
  },
)

/** Names the popover (an `h2`). */
export function GlassPopoverTitle({
  className = '',
  ...rest
}: { className?: string } & HTMLAttributes<HTMLHeadingElement>) {
  const state = useContext(PopoverStateContext)
  return <h2 id={state?.titleId} className={`px-1 text-[15px] font-semibold tracking-tight ${className}`} {...rest} />
}

/** Says what the popover is for (a `p`). */
export function GlassPopoverDescription({
  className = '',
  ...rest
}: { className?: string } & HTMLAttributes<HTMLParagraphElement>) {
  const state = useContext(PopoverStateContext)
  return <p id={state?.descriptionId} className={`-mt-2 px-1 text-[13px] leading-relaxed opacity-75 ${className}`} {...rest} />
}

/** A button that closes the popover; `onClick` runs as it does. */
export const GlassPopoverClose = forwardRef<HTMLButtonElement, GlassPopoverCloseProps>(
  function GlassPopoverClose({ variant = 'quiet', closeOnClick = true, className = '', onClick, type = 'button', ...rest }, ref) {
    const state = useContext(PopoverStateContext)
    const look =
      variant === 'solid'
        ? 'bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200 group-data-[glass-tone=dark]/glass:bg-white group-data-[glass-tone=dark]/glass:text-neutral-900 group-data-[glass-tone=dark]/glass:hover:bg-neutral-200 group-data-[glass-tone=light]/glass:bg-neutral-900 group-data-[glass-tone=light]/glass:text-white group-data-[glass-tone=light]/glass:hover:bg-neutral-800'
        : 'bg-black/[0.07] hover:bg-black/[0.12] dark:bg-white/[0.12] dark:hover:bg-white/[0.18] group-data-[glass-tone=dark]/glass:bg-white/[0.14] group-data-[glass-tone=dark]/glass:hover:bg-white/[0.22] group-data-[glass-tone=light]/glass:bg-black/[0.07] group-data-[glass-tone=light]/glass:hover:bg-black/[0.12]'

    return (
      <button
        ref={ref}
        type={type}
        // A press lights the surface where it lands, as a choice in a menu does.
        data-glass-pick=""
        onClick={(event) => {
          onClick?.(event)
          if (!event.defaultPrevented && closeOnClick) {
            state?.setOpen(false)
          }
        }}
        className={`inline-flex h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full px-4 text-[13px] font-semibold whitespace-nowrap outline-none transition-[background-color,transform] duration-150 select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3291FF] active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:active:scale-100 [&_svg]:size-3.5 [&_svg]:shrink-0 ${look} ${className}`}
        {...rest}
      />
    )
  },
)

export default GlassPopover
