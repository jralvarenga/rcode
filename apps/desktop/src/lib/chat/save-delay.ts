/** How often a small reply that is being written is saved. */
const FASTEST_MS = 1000
/** How often a long one is, since each save writes the whole turn again. */
const SLOWEST_MS = 10_000
/** Up to this size, a turn is saved every second. */
const SMALL_BYTES = 256 * 1024
/** From this size, every ten seconds. */
const LARGE_BYTES = 2 * 1024 * 1024

/**
 * How long a reply that is being written may go without being saved, from
 * how long its turn was when it was last saved: every second while small,
 * growing to every ten seconds from about 2 MB. Rust keeps every event since
 * the last save, so a page that reloads in between loses nothing.
 */
export function streamDelay(savedBytes: number): number {
  if (savedBytes <= SMALL_BYTES) return FASTEST_MS
  if (savedBytes >= LARGE_BYTES) return SLOWEST_MS
  const share = (savedBytes - SMALL_BYTES) / (LARGE_BYTES - SMALL_BYTES)
  return Math.round(FASTEST_MS + share * (SLOWEST_MS - FASTEST_MS))
}
