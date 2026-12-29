import { useEffect, useRef } from "react"

import { useOutsideStatus } from "@/hooks/outside/use-outside"
import { useSettings } from "@/hooks/use-settings"
import { clearError, showWarning } from "@/lib/errors"
import type { WaitingSignIn } from "@/models/outside"

const NONE: readonly WaitingSignIn[] = []
/** Anyone on the internet can start one, so more than these share a toast. */
const MOST_TOASTS = 2
const MANY = "many"

/**
 * Says when an app outside rcode waits to sign in, whichever page is open, so
 * the person can approve it from Settings (FR-OR-9). Mount it once in the
 * window.
 */
export function useSignInToasts(): void {
  const { data } = useOutsideStatus()
  const { section, open } = useSettings()
  const told = useRef(new Set<string>())
  // Of the computer this window shows, like the page that approves them.
  const waiting = data?.waiting ?? NONE

  useEffect(() => {
    const isMany = waiting.length > MOST_TOASTS
    const ids = new Set(isMany ? [MANY] : waiting.map(({ id }) => id))
    for (const id of told.current) {
      if (ids.has(id)) continue
      told.current.delete(id)
      clearError(`outside:${id}`)
    }
    // The page itself lists them.
    if (section === "outside") return
    const review = { label: "Review", onAction: () => open("outside") }
    if (isMany) {
      if (told.current.has(MANY)) return
      told.current.add(MANY)
      showWarning(
        "Several apps want to use rcode",
        "Approve only the one you just connected yourself.",
        { id: `outside:${MANY}`, action: review }
      )
      return
    }
    for (const { id, name } of waiting) {
      if (told.current.has(id)) continue
      told.current.add(id)
      showWarning(
        `${name} wants to use rcode`,
        "Approve it only if you just connected it yourself.",
        { id: `outside:${id}`, action: review }
      )
    }
  }, [waiting, section, open])
}
