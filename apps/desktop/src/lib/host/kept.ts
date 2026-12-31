/** What the window keeps of the computer whose chats it shows. */
const OWN_KEYS = [
  "rcode.tabs",
  "rcode.terminals",
  "rcode.browser",
  "rcode.devices.from",
  "rcode-preferences",
  "rcode-told-conflicts",
  "rcode-ai-reviews",
  "rcode-seen-pull-requests",
  "rcode-seen-issues",
  "rcode-disk-warning",
  "rcode-mcp-revision",
  "rcode-key-revisions",
  "rcode-prompt-stash",
]
/** What it read there, which is read again anyway. */
const CACHE_PREFIXES = [
  "rcode.home.",
  "rcode-pull-request-list",
  "rcode-issue-list:",
]
const KEPT_PREFIX = "rcode.kept."

type KeptStorage = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem" | "key" | "length"
>

/**
 * Puts away what the window keeps of one computer and brings back what it kept
 * of another, so tabs and preferences never get mixed. This computer is `here`.
 */
export function swapKept(storage: KeptStorage, from: string, to: string): void {
  if (from === to) return
  const mine = OWN_KEYS.flatMap((key) => {
    const value = storage.getItem(key)
    return value === null ? [] : [[key, value]]
  })
  const cached = Array.from({ length: storage.length }, (_, index) =>
    storage.key(index)
  ).filter((key) => CACHE_PREFIXES.some((prefix) => key?.startsWith(prefix)))
  for (const key of cached) if (key) storage.removeItem(key)
  // Before anything is lost, since storage can be full.
  storage.setItem(KEPT_PREFIX + from, JSON.stringify(Object.fromEntries(mine)))
  const theirs = readKept(storage.getItem(KEPT_PREFIX + to))
  for (const key of OWN_KEYS) storage.removeItem(key)
  storage.removeItem(KEPT_PREFIX + to)
  for (const [key, value] of Object.entries(theirs)) {
    if (typeof value === "string" && OWN_KEYS.includes(key)) {
      storage.setItem(key, value)
    }
  }
}

function readKept(text: string | null): Record<string, unknown> {
  try {
    const kept: unknown = JSON.parse(text ?? "{}")
    return typeof kept === "object" && kept !== null ? { ...kept } : {}
  } catch {
    return {}
  }
}
