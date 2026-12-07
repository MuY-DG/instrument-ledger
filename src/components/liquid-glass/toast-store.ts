// Lightweight React 18 toast queue store for Liquid Glass Toast.
// Supports toast(), toast.success/info/warning/error/loading(), toast.promise(),
// custom icons & arbitrary data payloads ("A toast of your own"), hover-paused timers,
// and multiple independent queues via createToaster().

import type { ReactNode } from 'react'

export type GlassToastType = 'default' | 'success' | 'info' | 'warning' | 'error' | 'loading'
export type GlassSwipeDirection = 'left' | 'right' | 'up' | 'down'

export type GlassToastActionConfig = {
  label: ReactNode
  /** Liquid Glass docs handler name */
  onAction?: () => void | Promise<unknown>
  /** Alias compatible with Sonner-style calls */
  onClick?: () => void | Promise<unknown>
  /** Optional link target instead of button */
  href?: string
}

export type GlassToastCancelConfig = {
  label: ReactNode
  onCancel?: () => void | Promise<unknown>
}

export type GlassToastOptions<T = unknown> = {
  id?: string
  title?: ReactNode
  description?: ReactNode
  type?: GlassToastType
  /** Auto-dismiss delay in ms. `Infinity` or `0` keeps the toast until dismissed. */
  duration?: number
  action?: GlassToastActionConfig
  cancel?: GlassToastCancelConfig
  /** Custom leading icon (or `null` to hide type icon). */
  icon?: ReactNode
  /** Custom payload read inside `<GlassToaster>{(item) => …}</GlassToaster>`. */
  data?: T
  onDismiss?: (id: string) => void
}

export type GlassToastData<T = unknown> = {
  id: string
  title?: ReactNode
  description?: ReactNode
  type: GlassToastType
  duration: number
  action?: GlassToastActionConfig
  cancel?: GlassToastCancelConfig
  icon?: ReactNode
  data?: T
  createdAt: number
  ending: boolean
  swipeDirection?: GlassSwipeDirection
}

type PromiseStateSpec<TData = unknown> =
  | ReactNode
  | (GlassToastOptions<TData> & { title?: ReactNode })

export type GlassToastPromiseOptions<TResult, TData = unknown> = {
  loading: PromiseStateSpec<TData>
  success: PromiseStateSpec<TData> | ((value: TResult) => PromiseStateSpec<TData>)
  error: PromiseStateSpec<TData> | ((error: unknown) => PromiseStateSpec<TData>)
  id?: string
}

export type GlassToasterApi = {
  <T = unknown>(title: ReactNode, options?: GlassToastOptions<T>): string
  <T = unknown>(options: GlassToastOptions<T>): string
  success: <T = unknown>(title: ReactNode, options?: GlassToastOptions<T>) => string
  error: <T = unknown>(title: ReactNode, options?: GlassToastOptions<T>) => string
  info: <T = unknown>(title: ReactNode, options?: GlassToastOptions<T>) => string
  warning: <T = unknown>(title: ReactNode, options?: GlassToastOptions<T>) => string
  loading: <T = unknown>(title: ReactNode, options?: GlassToastOptions<T>) => string
  promise: <TResult, TData = unknown>(
    promiseOrFn: Promise<TResult> | (() => Promise<TResult>),
    options: GlassToastPromiseOptions<TResult, TData>,
  ) => Promise<TResult>
  update: <T = unknown>(id: string, patch: Partial<GlassToastOptions<T>>) => void
  dismiss: (id?: string, swipeDirection?: GlassSwipeDirection) => void
  clear: () => void
  toasts: () => ReadonlyArray<GlassToastData>
  subscribe: (listener: () => void) => () => void
  setPaused: (paused: boolean) => void
}

const LEAVE_MS = 240
const MAX_HISTORY = 24

function defaultDurationFor(type: GlassToastType): number {
  if (type === 'loading') return Infinity
  if (type === 'error' || type === 'warning') return 5600
  return 4200
}

function isOptionsObject(val: unknown): val is GlassToastOptions {
  if (!val || typeof val !== 'object') return false
  // React elements have `$$typeof`
  if ('$$typeof' in val) return false
  return 'title' in val || 'description' in val || 'type' in val || 'data' in val || 'action' in val
}

function normalizeSpec<TData>(spec: PromiseStateSpec<TData>): GlassToastOptions<TData> {
  if (isOptionsObject(spec)) return spec as GlassToastOptions<TData>
  return { title: spec as ReactNode }
}

let seq = 0

export function createToaster(): GlassToasterApi {
  let list: GlassToastData[] = []
  let paused = false
  const listeners = new Set<() => void>()
  const timers = new Map<string, { handle: number | null; startedAt: number; remaining: number }>()
  const leaveTimers = new Map<string, number>()
  const onDismissMap = new Map<string, (id: string) => void>()

  const emit = () => {
    listeners.forEach((fn) => fn())
  }

  const clearTimer = (id: string) => {
    const rec = timers.get(id)
    if (rec?.handle != null) window.clearTimeout(rec.handle)
    timers.delete(id)
  }

  const scheduleTimer = (id: string, duration: number) => {
    clearTimer(id)
    if (!Number.isFinite(duration) || duration <= 0) return
    if (paused) {
      timers.set(id, { handle: null, startedAt: Date.now(), remaining: duration })
      return
    }
    const startedAt = Date.now()
    const handle = window.setTimeout(() => {
      timers.delete(id)
      dismiss(id)
    }, duration)
    timers.set(id, { handle, startedAt, remaining: duration })
  }

  const setPaused = (next: boolean) => {
    if (paused === next) return
    paused = next
    const now = Date.now()
    if (paused) {
      for (const [id, rec] of timers) {
        if (rec.handle != null) {
          window.clearTimeout(rec.handle)
          const elapsed = now - rec.startedAt
          timers.set(id, {
            handle: null,
            startedAt: now,
            remaining: Math.max(400, rec.remaining - elapsed),
          })
        }
      }
    } else {
      for (const [id, rec] of Array.from(timers.entries())) {
        if (rec.handle == null) {
          scheduleTimer(id, rec.remaining)
        }
      }
    }
  }

  const removeNow = (id: string) => {
    const lt = leaveTimers.get(id)
    if (lt != null) {
      window.clearTimeout(lt)
      leaveTimers.delete(id)
    }
    clearTimer(id)
    const cb = onDismissMap.get(id)
    onDismissMap.delete(id)
    const next = list.filter((t) => t.id !== id)
    if (next.length !== list.length) {
      list = next
      emit()
    }
    cb?.(id)
  }

  const dismiss = (id?: string, swipeDirection?: GlassSwipeDirection) => {
    if (id === undefined) {
      const activeIds = list.filter((t) => !t.ending).map((t) => t.id)
      if (activeIds.length === 0) return
      list = list.map((t) => (t.ending ? t : { ...t, ending: true }))
      for (const tid of activeIds) {
        clearTimer(tid)
        if (!leaveTimers.has(tid)) {
          leaveTimers.set(
            tid,
            window.setTimeout(() => removeNow(tid), LEAVE_MS),
          )
        }
      }
      emit()
      return
    }

    const existing = list.find((t) => t.id === id)
    if (!existing || existing.ending) return
    clearTimer(id)
    list = list.map((t) => (t.id === id ? { ...t, ending: true, swipeDirection } : t))
    emit()
    if (!leaveTimers.has(id)) {
      leaveTimers.set(
        id,
        window.setTimeout(() => removeNow(id), swipeDirection ? 300 : LEAVE_MS),
      )
    }
  }

  const upsert = <T = unknown>(
    titleOrOpts: ReactNode | GlassToastOptions<T>,
    maybeOpts?: GlassToastOptions<T>,
    forcedType?: GlassToastType,
  ): string => {
    const opts: GlassToastOptions<T> = isOptionsObject(titleOrOpts)
      ? titleOrOpts
      : { ...(maybeOpts ?? {}), title: titleOrOpts }

    const type: GlassToastType = forcedType ?? opts.type ?? 'default'
    const id = opts.id ?? `lg-toast-${++seq}`
    const duration = opts.duration !== undefined ? opts.duration : defaultDurationFor(type)

    if (opts.onDismiss) onDismissMap.set(id, opts.onDismiss)

    const existingIdx = list.findIndex((t) => t.id === id)
    if (existingIdx >= 0) {
      // Cancel any in-flight leave if the same id is reused
      const lt = leaveTimers.get(id)
      if (lt != null) {
        window.clearTimeout(lt)
        leaveTimers.delete(id)
      }
      const prev = list[existingIdx]
      const updated: GlassToastData = {
        ...prev,
        title: opts.title !== undefined ? opts.title : prev.title,
        description: opts.description !== undefined ? opts.description : prev.description,
        type,
        duration,
        action: opts.action !== undefined ? opts.action : prev.action,
        cancel: opts.cancel !== undefined ? opts.cancel : prev.cancel,
        icon: opts.icon !== undefined ? opts.icon : prev.icon,
        data: opts.data !== undefined ? opts.data : prev.data,
        ending: false,
        swipeDirection: undefined,
      }
      list = [updated, ...list.filter((t) => t.id !== id)]
    } else {
      const item: GlassToastData = {
        id,
        title: opts.title,
        description: opts.description,
        type,
        duration,
        action: opts.action,
        cancel: opts.cancel,
        icon: opts.icon,
        data: opts.data,
        createdAt: Date.now(),
        ending: false,
      }
      list = [item, ...list].slice(0, MAX_HISTORY)
    }

    scheduleTimer(id, duration)
    emit()
    return id
  }

  const update = <T = unknown>(id: string, patch: Partial<GlassToastOptions<T>>) => {
    const prev = list.find((t) => t.id === id)
    if (!prev) return
    const nextType = patch.type ?? prev.type
    const nextDuration =
      patch.duration !== undefined
        ? patch.duration
        : patch.type !== undefined
          ? defaultDurationFor(nextType)
          : prev.duration

    if (patch.onDismiss) onDismissMap.set(id, patch.onDismiss)

    list = list.map((t) =>
      t.id === id
        ? {
            ...t,
            title: patch.title !== undefined ? patch.title : t.title,
            description: patch.description !== undefined ? patch.description : t.description,
            type: nextType,
            duration: nextDuration,
            action: 'action' in patch ? patch.action : t.action,
            cancel: 'cancel' in patch ? patch.cancel : t.cancel,
            icon: 'icon' in patch ? patch.icon : t.icon,
            data: 'data' in patch ? patch.data : t.data,
            ending: false,
          }
        : t,
    )
    scheduleTimer(id, nextDuration)
    emit()
  }

  const api = ((a: ReactNode | GlassToastOptions, b?: GlassToastOptions) =>
    upsert(a, b)) as GlassToasterApi

  api.success = (title, options) => upsert(title, options, 'success')
  api.error = (title, options) => upsert(title, options, 'error')
  api.info = (title, options) => upsert(title, options, 'info')
  api.warning = (title, options) => upsert(title, options, 'warning')
  api.loading = (title, options) => upsert(title, options, 'loading')

  api.promise = <TResult, TData = unknown>(
    promiseOrFn: Promise<TResult> | (() => Promise<TResult>),
    options: GlassToastPromiseOptions<TResult, TData>,
  ): Promise<TResult> => {
    const loadSpec = normalizeSpec(options.loading)
    const id = upsert(
      { ...loadSpec, id: options.id ?? loadSpec.id, duration: Infinity },
      undefined,
      'loading',
    )
    const work = typeof promiseOrFn === 'function' ? promiseOrFn() : promiseOrFn
    work.then(
      (value) => {
        const raw = typeof options.success === 'function' ? options.success(value) : options.success
        const spec = normalizeSpec(raw)
        update(id, {
          ...spec,
          type: spec.type ?? 'success',
          action: spec.action,
          cancel: spec.cancel,
        })
      },
      (err) => {
        const raw = typeof options.error === 'function' ? options.error(err) : options.error
        const spec = normalizeSpec(raw)
        update(id, {
          ...spec,
          type: spec.type ?? 'error',
          action: spec.action,
          cancel: spec.cancel,
        })
      },
    )
    return work
  }

  api.update = update
  api.dismiss = dismiss
  api.clear = () => dismiss()
  api.toasts = () => list
  api.subscribe = (listener) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }
  api.setPaused = setPaused

  return api
}

export const toast = createToaster()
