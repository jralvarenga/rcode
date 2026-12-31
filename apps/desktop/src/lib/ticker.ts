type Clock = {
  now: () => number
  setInterval: (run: () => void, every: number) => number
  clearInterval: (id: number) => void
}

export type Ticker = {
  /** Calls `listener` on every tick. Returns what stops it. */
  subscribe: (listener: () => void) => () => void
  /** The time of the last tick, the same object until the next one. */
  read: () => Date
}

const realClock: Clock = {
  now: Date.now,
  setInterval: (run, every) => window.setInterval(run, every),
  clearInterval: (id) => window.clearInterval(id),
}

/**
 * One timer shared by everything that shows the time, running only while
 * something listens. Without listeners, reading it gives the time now once
 * the last tick is a period old.
 */
export function createTicker(every: number, clock = realClock): Ticker {
  const listeners = new Set<() => void>()
  let current = new Date(clock.now())
  let timer: number | undefined

  function tick(): void {
    current = new Date(clock.now())
    for (const listener of listeners) listener()
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      timer ??= clock.setInterval(tick, every)
      return () => {
        listeners.delete(listener)
        if (listeners.size || timer === undefined) return
        clock.clearInterval(timer)
        timer = undefined
      }
    },
    read() {
      if (!listeners.size && clock.now() - current.getTime() >= every) {
        current = new Date(clock.now())
      }
      return current
    },
  }
}
