import type { PaletteItem } from "@/lib/palette/items"

/**
 * Whether a row of the palette would show the same thing. Actions are made
 * again on every render, so they're compared by what they show.
 */
export function isSamePaletteItem(a: PaletteItem, b: PaletteItem): boolean {
  if (a === b) return true
  if (a.id !== b.id) return false
  switch (a.kind) {
    case "chats":
      return b.kind === a.kind && a.chat === b.chat
    case "messages":
      return b.kind === a.kind && a.chat === b.chat && a.match === b.match
    case "projects":
      return b.kind === a.kind && a.project === b.project
    case "pullRequests":
      return b.kind === a.kind && a.pullRequest === b.pullRequest
    case "issues":
      return b.kind === a.kind && a.issue === b.issue
    case "actions":
      return (
        b.kind === a.kind &&
        a.action.title === b.action.title &&
        a.action.place === b.action.place &&
        a.action.icon === b.action.icon &&
        a.action.shortcut === b.action.shortcut
      )
  }
}

/** Whether two searches mark the same words. */
export function isSameWords(
  a: readonly string[],
  b: readonly string[]
): boolean {
  return (
    a === b || (a.length === b.length && a.every((word, i) => word === b[i]))
  )
}
