import { useEffect, useState } from "react"

/** Longer than between the clicks of a double-click. */
const SETTLE_MS = 600

/**
 * Whether what this belongs to has been there for a moment. A click meant for
 * what was in its place before must not press it.
 */
export function useSettled(): boolean {
  const [isSettled, setSettled] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), SETTLE_MS)
    return () => clearTimeout(timer)
  }, [])
  return isSettled
}
