import { useEffect, useState } from "react"

/** Whether a moment has passed, and shows it when it does. */
export function useHasPassed(at: number): boolean {
  const [passed, setPassed] = useState<number>()

  useEffect(() => {
    const timer = setTimeout(() => setPassed(at), at - Date.now())
    return () => clearTimeout(timer)
  }, [at])

  return passed === at
}
