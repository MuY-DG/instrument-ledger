'use client'

// GlassTabs — a segmented control whose selection slides as a liquid glass lens.
// Adapted from liquidglass.onemorethink.dev (MIT — https://github.com/bilalgursen/liquid-glass)
// to run natively on React 18 + Tailwind v3 without requiring `@ui-sdk/react`.

import { useCallback, useRef, type KeyboardEvent, type ReactNode } from 'react'

import { GlassLens } from './glass-lens'

export type GlassTabOption<T extends string> = {
  value: T
  label: ReactNode
  icon?: ReactNode
  'aria-label'?: string
  disabled?: boolean
}

export type GlassTabsSize = 'xs' | 'sm' | 'md' | 'lg'

export type GlassTabsProps<T extends string> = {
  options: readonly GlassTabOption<T>[]
  value: T | null
  onValueChange: (value: T) => void
  'aria-label': string
  /** Side by side (default) or stacked. */
  orientation?: 'horizontal' | 'vertical'
  /** Submits the selected value under this name with the form around it. */
  name?: string
  size?: GlassTabsSize
  /** Expand options equally to fill the track width. */
  fullWidth?: boolean
  /** Classes of the selected (resting) pill; its background colour is the lens colour. */
  highlightClassName?: string
  className?: string
  itemClassName?: string
}

const sizes: Record<GlassTabsSize, string> = {
  xs: 'h-[26px] px-2.5 text-[11px] gap-1 [&_svg]:size-3',
  sm: 'h-7 px-3 text-xs gap-1.5 [&_svg]:size-3.5',
  md: 'h-8 px-3.5 text-[13px] gap-1.5 [&_svg]:size-4',
  lg: 'h-10 px-4 text-sm gap-2 [&_svg]:size-4',
}

// Outer corners concentric with the pill items (`item half-height + track padding`).
const stacked: Record<GlassTabsSize, string> = {
  xs: 'rounded-[16px]',
  sm: 'rounded-[18px]',
  md: 'rounded-[20px]',
  lg: 'rounded-[24px]',
}

export function GlassTabs<T extends string>({
  options,
  value,
  onValueChange,
  orientation = 'horizontal',
  name,
  size = 'md',
  fullWidth = false,
  highlightClassName = 'bg-white shadow-[0_1px_2px_rgba(15,23,42,0.08)] dark:bg-neutral-700 dark:shadow-none',
  className = '',
  itemClassName = '',
  ...aria
}: GlassTabsProps<T>) {
  const vertical = orientation === 'vertical'
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])
  const corners = /(^|\s)!?rounded-/.test(className)
    ? ''
    : vertical
      ? stacked[size]
      : 'rounded-full'
  const trackPadding = size === 'xs' ? 'p-[3px] gap-0.5' : 'p-1 gap-1'

  const enabledIndices = options
    .map((o, idx) => (o.disabled ? -1 : idx))
    .filter((idx) => idx >= 0)

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
      if (enabledIndices.length === 0) return
      const pos = enabledIndices.indexOf(currentIndex)
      if (pos < 0) return

      const prevKey = vertical ? 'ArrowUp' : 'ArrowLeft'
      const nextKey = vertical ? 'ArrowDown' : 'ArrowRight'
      let targetIdx: number | null = null

      if (e.key === nextKey) {
        targetIdx = enabledIndices[(pos + 1) % enabledIndices.length]
      } else if (e.key === prevKey) {
        targetIdx =
          enabledIndices[(pos - 1 + enabledIndices.length) % enabledIndices.length]
      } else if (e.key === 'Home') {
        targetIdx = enabledIndices[0]
      } else if (e.key === 'End') {
        targetIdx = enabledIndices[enabledIndices.length - 1]
      }

      if (targetIdx !== null) {
        e.preventDefault()
        const nextOpt = options[targetIdx]
        if (nextOpt && !nextOpt.disabled) {
          onValueChange(nextOpt.value)
          itemRefs.current[targetIdx]?.focus()
        }
      }
    },
    [enabledIndices, onValueChange, options, vertical],
  )

  const firstEnabledIdx = enabledIndices[0] ?? 0
  const selectedIdx = options.findIndex((o) => o.value === value && !o.disabled)
  const tabStopIdx = selectedIdx >= 0 ? selectedIdx : firstEnabledIdx

  return (
    <div
      role="radiogroup"
      aria-label={aria['aria-label']}
      aria-orientation={orientation}
      data-orientation={orientation}
      data-glass-host=""
      className={`relative isolate ${fullWidth ? 'flex w-full' : 'inline-flex'} ${
        vertical ? 'flex-col items-stretch' : 'items-center'
      } ${trackPadding} ${corners} bg-black/[0.05] dark:bg-white/[0.08] ${className}`}
    >
      <GlassLens value={value} orientation={orientation} />
      {options.map((o, idx) => {
        const selected = o.value === value
        return (
          <button
            key={o.value}
            ref={(el) => {
              itemRefs.current[idx] = el
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={o['aria-label']}
            disabled={o.disabled}
            tabIndex={idx === tabStopIdx ? 0 : -1}
            onClick={() => {
              if (!o.disabled && o.value !== value) {
                onValueChange(o.value)
              }
            }}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={`relative inline-flex cursor-pointer items-center justify-center rounded-full font-semibold whitespace-nowrap transition-colors duration-200 outline-none select-none focus-visible:ring-2 focus-visible:ring-zinc-400/50 disabled:cursor-not-allowed disabled:opacity-40 [&_svg]:shrink-0 ${
              fullWidth ? 'min-w-0 flex-1' : ''
            } ${sizes[size]} ${
              selected
                ? 'text-neutral-900 dark:text-white'
                : 'text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white'
            } ${itemClassName}`}
          >
            {selected && (
              <span
                aria-hidden
                data-glass-highlight=""
                className={`absolute inset-0 rounded-full ${highlightClassName}`}
              />
            )}
            {name && (
              <input
                type="radio"
                name={name}
                value={o.value}
                checked={selected}
                readOnly
                tabIndex={-1}
                aria-hidden
                className="sr-only"
              />
            )}
            {o.icon && <span className="relative z-20 flex">{o.icon}</span>}
            {o.label !== undefined && o.label !== null && o.label !== '' && (
              <span className="relative z-20 inline-flex items-center gap-1">{o.label}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}

export default GlassTabs
