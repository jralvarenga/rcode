import type { RemoteStream } from "@/lib/remote/rpc"

/** Where the work behind a stream puts what the app should get. */
export type Outlet = {
  emit: (value: unknown) => void
  /**
   * Waits until the app took everything so far, so work that follows something
   * fast tells a slow app the latest instead of all of it.
   */
  taken: () => Promise<void>
  /** Aborted when the app stops following, or is gone. */
  signal: AbortSignal
}

/**
 * A stream fed by work of its own. It ends when the work does, and fails with
 * what the work throws, after everything it said before.
 */
export function liveStream(
  work: (outlet: Outlet) => Promise<void>,
  onCancel?: () => void
): RemoteStream {
  const controller = new AbortController()
  let values: unknown[] = []
  let waiting: (() => void)[] = []
  let touch: () => void = () => undefined
  let failure: { error: unknown } | undefined
  let isDone = false

  const release = () => {
    const ready = waiting
    waiting = []
    for (const resolve of ready) resolve()
  }

  return {
    start: (onNews) => {
      touch = onNews
      work({
        emit: (value) => {
          if (controller.signal.aborted) return
          values.push(value)
          touch()
        },
        taken: () =>
          values.length && !controller.signal.aborted
            ? new Promise((resolve) => waiting.push(resolve))
            : Promise.resolve(),
        signal: controller.signal,
      })
        .catch((error: unknown) => {
          failure = { error }
        })
        .finally(() => {
          isDone = true
          if (!controller.signal.aborted) touch()
        })
    },
    pull: () => {
      if (!values.length) {
        if (failure) throw failure.error
        return []
      }
      const taken = values
      values = []
      release()
      return taken
    },
    isDone: () => isDone,
    close: (isCanceled) => {
      if (isCanceled && !isDone) onCancel?.()
      controller.abort()
      values = []
      release()
    },
  }
}

/** Waits, or stops waiting when the app goes. */
export function pause(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener("abort", finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    signal.addEventListener("abort", finish)
  })
}
