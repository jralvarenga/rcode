import { useEffect, useState } from "react"

/** Returns how long something has taken, once a second while it goes on. */
export function useElapsed(startedAt: number, endedAt?: number): number {
  const [now, setNow] = useState(Date.now)

  useEffect(() => {
    if (endedAt) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [endedAt])

  return Math.max(0, (endedAt ?? now) - startedAt)
}
