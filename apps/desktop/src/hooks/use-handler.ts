import { useCallback, useLayoutEffect, useRef } from "react"

/**
 * Returns a function that stays the same between renders and always calls the
 * latest `handler`, so a memoized child given it doesn't render again. Call it
 * from events and effects, not while rendering.
 */
export function useHandler<Args extends unknown[], Result>(
  handler: (...args: Args) => Result
): (...args: Args) => Result {
  const latest = useRef(handler)
  useLayoutEffect(() => {
    latest.current = handler
  })
  return useCallback((...args: Args) => latest.current(...args), [])
}
