import { useEffect, useState } from "react"

/** The time, once a second while `isLive`, for countdowns and "ago" labels. */
export function useNow(isLive = true): number {
  const [now, setNow] = useState(Date.now)

  useEffect(() => {
    if (!isLive) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [isLive])

  return now
}
