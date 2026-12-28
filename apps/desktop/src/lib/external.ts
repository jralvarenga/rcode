import { openUrl } from "@tauri-apps/plugin-opener"

import { showError } from "@/lib/errors"
import { isDesktopApp } from "@/lib/platform"

/**
 * Opens a URL in the default browser, through the opener plugin in Tauri and
 * a new tab in a plain browser.
 */
export async function openExternal(url: string): Promise<void> {
  if (isDesktopApp) {
    await openUrl(url).catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error)
      throw new Error(`Couldn’t open the browser. ${reason}`.trim())
    })
    return
  }

  window.open(url, "_blank", "noopener,noreferrer")
}

/** Opens a URL from a click, and says so when it can't. */
export function openLink(url: string): void {
  openExternal(url).catch((error: unknown) => showError(error))
}
