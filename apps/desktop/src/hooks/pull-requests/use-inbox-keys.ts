import { type RefObject, useEffect } from "react"

import { matchShortcut } from "@/lib/shortcuts/store"

/**
 * Its shortcuts, `j` and `k` by default, move the focus through the rows of pull requests or issues, like a mail app, and Enter
 * opens the one it's on.
 */
export function useInboxKeys(list: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const action = matchShortcut(event, [
        "pullRequests.next",
        "pullRequests.previous",
      ])
      if (!action) return
      const target = event.target as HTMLElement | null
      if (target?.closest("input, textarea, [role=menu], [role=dialog]")) return
      const rows = [
        ...(list.current?.querySelectorAll<HTMLElement>(
          "[data-pull-request], [data-issue]"
        ) ?? []),
      ]
      const at = rows.indexOf(document.activeElement as HTMLElement)
      const next =
        rows[action === "pullRequests.next" ? at + 1 : Math.max(0, at - 1)]
      if (!next) return
      event.preventDefault()
      next.focus({ preventScroll: true, focusVisible: true } as FocusOptions)
      next.closest("tr")?.scrollIntoView({ block: "nearest" })
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [list])
}
