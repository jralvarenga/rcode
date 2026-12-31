import type { ComponentType } from "react"

export type LazyValue<T> = {
  /** Loads its code, once. A load that failed is tried again next time. */
  preload: () => Promise<T>
  /** What the code gives, once it's loaded. */
  read: () => T | undefined
  /** Calls `listener` once the code is loaded. Returns what stops it. */
  subscribe: (listener: () => void) => () => void
}

/** A part of the window whose code loads apart from the rest. */
export type LazyPart<Props> = LazyValue<ComponentType<Props>>

/**
 * Code that loads apart from the rest, so it doesn't slow the start. Read it
 * once it's loaded, and load it when the window is idle or when it's needed.
 */
export function lazyValue<T>(load: () => Promise<T>): LazyValue<T> {
  const listeners = new Set<() => void>()
  let loaded: T | undefined
  let loading: Promise<T> | undefined

  return {
    preload() {
      loading ??= load().then(
        (value) => {
          loaded = value
          for (const listener of listeners) listener()
          return value
        },
        (error: unknown) => {
          loading = undefined
          throw error
        }
      )
      return loading
    },
    read: () => loaded,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

/**
 * A part of the window that loads apart from the rest. It shows only once
 * loaded, so it never flashes in: load it when the window is idle or when the
 * pointer comes near what opens it.
 */
export function lazyPart<Props>(
  load: () => Promise<ComponentType<Props>>
): LazyPart<Props> {
  return lazyValue(load)
}

/**
 * Runs `run` once the window has a moment, or after `timeout` ms at the latest.
 * Returns what cancels it.
 */
export function whenIdle(run: () => void, timeout = 1500): () => void {
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(run, { timeout })
    return () => window.cancelIdleCallback(id)
  }
  const id = window.setTimeout(run, timeout)
  return () => window.clearTimeout(id)
}
