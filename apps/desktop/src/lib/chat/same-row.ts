import type { ListedChat } from "@/models/chat"

/**
 * Whether two listings of a chat show the same. The list is grouped again
 * into new objects, but what each field holds keeps its identity while it
 * doesn't change.
 */
export function isSameListing(a: ListedChat, b: ListedChat): boolean {
  if (a === b) return true
  const keys = Object.keys(a) as (keyof ListedChat)[]
  if (keys.length !== Object.keys(b).length) return false
  return keys.every((key) => isSameValue(a[key], b[key]))
}

/** Whether two lists hold the same chats in the same order. */
export function isSameListings(
  a: readonly ListedChat[],
  b: readonly ListedChat[]
): boolean {
  return (
    a === b ||
    (a.length === b.length &&
      a.every((chat, index) => {
        const other = b[index]
        return other !== undefined && isSameListing(chat, other)
      }))
  )
}

/** Dates are made again when a listing is read again, with the same time. */
function isSameValue(a: unknown, b: unknown): boolean {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime()
  return Object.is(a, b)
}
