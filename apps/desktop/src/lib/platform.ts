import { isTauri } from "@tauri-apps/api/core"

/** Native macOS window, where the sidebar vibrancy and traffic lights exist. */
export const isMacTauri = isTauri() && /Mac/i.test(navigator.userAgent)
