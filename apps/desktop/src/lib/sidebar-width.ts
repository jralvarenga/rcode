const storageKey = "sidebar-width"

/**
 * How wide the sidebar can be, in pixels. The minimum clears the traffic
 * lights and the topbar buttons above it. The maximum leaves the workspace
 * 440px in the smallest window.
 */
export const sidebarWidth = { min: 208, default: 240, max: 360 } as const

/** Keeps a width between the sidebar's minimum and maximum. */
export function clampSidebarWidth(width: number): number {
  return Math.round(
    Math.min(sidebarWidth.max, Math.max(sidebarWidth.min, width))
  )
}

/** Reads a saved width. Without a usable one, it's the default. */
export function parseSidebarWidth(saved: string | null): number {
  const width = Number.parseFloat(saved ?? "")
  return Number.isFinite(width)
    ? clampSidebarWidth(width)
    : sidebarWidth.default
}

/** The width the sidebar had last time. */
export function loadSidebarWidth(): number {
  return parseSidebarWidth(localStorage.getItem(storageKey))
}

/** Remembers the sidebar's width, also across app launches. */
export function saveSidebarWidth(width: number): void {
  localStorage.setItem(storageKey, String(width))
}
