/** The least room a docked panel and the chat beside it keep. */
export const MIN_PANEL = 360
export const MIN_CHAT = 340

/** How wide a panel that takes `share` of `width` is, within its limits. */
export function fitPanel(share: number, width: number): number {
  return Math.round(
    Math.max(MIN_PANEL, Math.min(width * share, width - MIN_CHAT))
  )
}
