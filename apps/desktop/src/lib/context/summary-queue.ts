interface Job {
  key: string
  signal?: AbortSignal
  run: () => Promise<void>
}

/** Serializes agent work, deduplicates turns, and retries failures once. */
export function createSummaryQueue(retryDelay = 1500) {
  const pending = new Map<string, Promise<boolean>>()
  let tail = Promise.resolve()

  function enqueue({ key, signal, run }: Job): Promise<boolean> {
    const existing = pending.get(key)
    if (existing) return existing
    const result = tail.then(async () => {
      for (let attempt = 0; attempt < 2 && !signal?.aborted; attempt++) {
        try {
          await run()
          return !signal?.aborted
        } catch {
          if (!attempt && !signal?.aborted) {
            await new Promise((resolve) => setTimeout(resolve, retryDelay))
          }
        }
      }
      return false
    })
    pending.set(key, result)
    tail = result.then(() => {
      pending.delete(key)
    })
    return result
  }

  return { enqueue }
}
