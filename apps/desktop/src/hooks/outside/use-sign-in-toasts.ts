import { useEffect, useRef } from "react"

import { useOutsideStatus } from "@/hooks/outside/use-outside"
import { useSettings } from "@/hooks/use-settings"
import { clearError, showWarning } from "@/lib/errors"
import type { WaitingSignIn } from "@/models/outside"

const NONE: readonly WaitingSignIn[] = []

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
    const ids = new Set(waiting.map(({ id }) => id))
    for (const id of told.current) {
      if (ids.has(id)) continue
      told.current.delete(id)
      clearError(`outside:${id}`)
    }
    // The page itself lists them.
    if (section === "outside") return
    for (const { id, name } of waiting) {
      if (told.current.has(id)) continue
      told.current.add(id)
      showWarning(
        `${name} wants to use rcode`,
        "Approve it only if you just connected it yourself.",
        {
          id: `outside:${id}`,
          action: { label: "Review", onAction: () => open("outside") },
        }
      )
    }
  }, [waiting, section, open])
}
