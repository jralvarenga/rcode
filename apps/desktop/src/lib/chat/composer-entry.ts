/** A composer's shape, for another composer to grow out of. */
export interface ComposerMetrics {
  groupHeight: number
  radius: string
  attachHeight: number
  textareaHeight: number
  marginBottom: string
  paddingLeft: string
  paddingRight: string
  paddingBottom: string
}

/**
 * Home's composer handing what is being written to New chat: where it was on
 * screen and its shape, so the new one picks up from there.
 */
export type ComposerEntry = {
  chatId: string
  /** Where its box was, in the window. */
  top: number
  left: number
  metrics: ComposerMetrics
}

/** Long enough for the page to change, short enough to never go stale. */
const FRESH_FOR_MS = 1000

let pending: (ComposerEntry & { at: number }) | undefined

/** Leaves the composer's place for the next page to pick up. */
export function handOver(entry: ComposerEntry): void {
  pending = { ...entry, at: Date.now() }
}

/**
 * Picks up what Home handed over to this chat. It's left in place, since
 * React may set a page up twice, and goes stale on its own.
 */
export function takeEntry(chatId: string): ComposerEntry | undefined {
  if (!pending || pending.chatId !== chatId) return undefined
  return Date.now() - pending.at < FRESH_FOR_MS ? pending : undefined
}
