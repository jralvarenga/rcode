import { useRef } from "react"

/**
 * Runs one task at a time, and ignores the ones asked for meanwhile. A second
 * click can come before the page knows that the first one started.
 */
export function useSingleRun(): (task: () => Promise<void>) => Promise<void> {
  const isRunning = useRef(false)
  return async (task) => {
    if (isRunning.current) return
    isRunning.current = true
    try {
      await task()
    } finally {
      isRunning.current = false
    }
  }
}
