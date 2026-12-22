import { useRouter } from "@tanstack/react-router"
import { useCallback, useEffect, useState } from "react"

type HistoryNavigation = {
  canGoBack: boolean
  canGoForward: boolean
  back: () => void
  forward: () => void
}

/**
 * Moves through the router's history, and binds ⌘[ and ⌘] to it. The browser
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
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return
      if (event.key === "[") {
        event.preventDefault()
        back()
      } else if (event.key === "]") {
        event.preventDefault()
        forward()
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [back, forward])

  return { canGoBack: index > 0, canGoForward: index < last, back, forward }
}
