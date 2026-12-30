import { useEffect } from "react"

import { openPage } from "@/lib/browser/engine"
import type { BrowserTab } from "@/lib/browser/store"

/**
 * Opens the page of a tab someone looks at when it isn't open: one from before
 * a restart, or whose browser ended.
 */
export function useReopenPage(tab: BrowserTab | undefined): void {
  const id = tab?.id
  const isClosed =
    tab && !tab.session && !tab.failure && tab.url !== "about:blank"
  useEffect(() => {
    // The tab says so when it can't.
    if (id && isClosed) openPage(id).catch(() => undefined)
  }, [id, isClosed])
}
