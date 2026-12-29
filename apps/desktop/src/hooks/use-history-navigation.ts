import { useRouter } from "@tanstack/react-router"
import { useCallback, useEffect, useState } from "react"

import { matchShortcut } from "@/lib/shortcuts/store"

type HistoryNavigation = {
  canGoBack: boolean
  canGoForward: boolean
  back: () => void
  forward: () => void
}

/** Returns whether the keys belong to a text field or an open dialog. */
function isBusy(): boolean {
  const focused = document.activeElement
  return (
    Boolean(focused?.matches("input, textarea")) ||
    (focused instanceof HTMLElement && focused.isContentEditable) ||
    document.querySelector(
      '[role="dialog"]:not([hidden], [data-closed], [aria-hidden="true"])'
    ) !== null
  )
}

/**
 * Moves through the router's history, and binds its shortcuts to it, ⌘[ and
 * ⌘] by default. The browser
 * doesn't tell whether there is a forward entry, so this remembers the last
 * one; a reload forgets it.
 */
export function useHistoryNavigation(): HistoryNavigation {
  const { history } = useRouter()
  const [{ index, last }, setPosition] = useState(() => {
    const start = history.location.state.__TSR_index
    return { index: start, last: start }
  })

  const back = useCallback(() => history.back(), [history])
  const forward = useCallback(() => history.forward(), [history])

  useEffect(
    () =>
      history.subscribe(({ location, action }) => {
        const next = location.state.__TSR_index
        setPosition((current) => ({
          index: next,
          last: action.type === "PUSH" ? next : Math.max(current.last, next),
        }))
      }),
    [history]
  )

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || isBusy()) return
      const action = matchShortcut(event, ["history.back", "history.forward"])
      if (!action) return
      event.preventDefault()
      if (action === "history.back") back()
      else forward()
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [back, forward])

  return { canGoBack: index > 0, canGoForward: index < last, back, forward }
}
