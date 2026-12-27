import { isTauri } from "@tauri-apps/api/core"

/** Native macOS window, where the sidebar vibrancy and traffic lights exist. */
export const isMacTauri = isTauri() && /Mac/i.test(navigator.userAgent)

export const isMac = /Mac/i.test(navigator.userAgent)
export const isWindows = /Windows/i.test(navigator.userAgent)

/** The key shortcuts are held with: ⌘ on macOS, Ctrl elsewhere. */
export const modifierKey = isMac ? "⌘" : "Ctrl+"

/** Whether that key is held, and not the other platform's. */
export function hasModifier(event: { metaKey: boolean; ctrlKey: boolean }) {
  return isMac ? event.metaKey : event.ctrlKey
}
