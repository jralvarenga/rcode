import { type RefObject, useEffect, useRef } from "react"

/**
 * Brings the returned ref's element into view on mount and whenever `change`
 * does, for content that appears below the fold.
 */
export function useScrollIntoView(
  change: string
): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null)

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs per change
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest" })
  }, [change])

  return ref
}
