import { type ComponentType, useEffect, useSyncExternalStore } from "react"
import { showError } from "@/lib/errors"
import { type LazyPart, whenIdle } from "@/lib/lazy-part"

interface Options {
  /** Whether the person asked for it, so it loads now and says so if it can't. */
  isWanted: boolean
  /** What failing to load it is called, in the toast. */
  errorTitle: string
}

/**
 * The component of a part that loads apart from the rest, once loaded. It
 * loads when the window is idle after the start, or at once when it's wanted.
 * A load that fails while it's wanted says so in a toast, and is tried again
 * the next time.
 */
export function useLazyPart<Props>(
  part: LazyPart<Props>,
  { isWanted, errorTitle }: Options
): ComponentType<Props> | undefined {
  const component = useSyncExternalStore(part.subscribe, part.read)

  useEffect(() => {
    if (component) return
    if (!isWanted)
      return whenIdle(() => void part.preload().catch(() => undefined))
    part.preload().catch((error: unknown) => showError(error, errorTitle))
  }, [component, isWanted, part, errorTitle])

  return component
}
