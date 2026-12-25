/** The drawer's height, after T3 Code's. */
export const drawerHeight = { default: 280, min: 180 }

/** The most of the window it takes. */
const SHARE = 0.75
/** What stays for the topbar, and the page over the drawer. */
const REST = 260

export function maxDrawerHeight(windowHeight: number): number {
  return Math.max(
    drawerHeight.min,
    Math.min(Math.floor(windowHeight * SHARE), windowHeight - REST)
  )
}

export function clampDrawerHeight(
  height: number,
  windowHeight: number
): number {
  return Math.round(
    Math.min(Math.max(height, drawerHeight.min), maxDrawerHeight(windowHeight))
  )
}
