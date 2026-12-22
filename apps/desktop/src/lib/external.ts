import { isTauri } from "@tauri-apps/api/core"
import { openUrl } from "@tauri-apps/plugin-opener"

/**
 * Opens a URL in the default browser, through the opener plugin in Tauri and
 * a new tab in a plain browser.
 */
export async function openExternal(url: string): Promise<void> {
  if (isTauri()) {
    await openUrl(url).catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error)
      throw new Error(`Couldn’t open the browser. ${reason}`.trim())
    })
    return
  }

  window.open(url, "_blank", "noopener,noreferrer")
}
