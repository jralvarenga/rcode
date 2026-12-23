import { type RefObject, useEffect } from "react"

/**
 * `j` and `k` move the focus through the rows, like a mail app, and Enter
 * opens the one it's on.
 */
export function useInboxKeys(list: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key !== "j" && event.key !== "k") return
      const target = event.target as HTMLElement | null
      if (target?.closest("input, textarea, [role=menu], [role=dialog]")) return
      const rows = [
        ...(list.current?.querySelectorAll<HTMLElement>(
          "[data-pull-request]"
        ) ?? []),
      ]
      const at = rows.indexOf(document.activeElement as HTMLElement)
      const next = rows[event.key === "j" ? at + 1 : Math.max(0, at - 1)]
      if (!next) return
      event.preventDefault()
      next.focus({ preventScroll: true, focusVisible: true } as FocusOptions)
      next.closest("tr")?.scrollIntoView({ block: "nearest" })
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [list])
}
