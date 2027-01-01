const TURN_MS = 2
const MIN_TURNS = 15

/**
 * Lets work that was started go on for `ms` or longer: what waits for a
 * promise, a frame or a timer. Many short waits instead of a long one, since
 * on a busy computer one timer can end before what it waits for had a turn.
 */
export async function settle(ms = 30): Promise<void> {
  const turns = Math.max(MIN_TURNS, Math.ceil(ms / TURN_MS))
  for (let turn = 0; turn < turns; turn++) {
    await new Promise((resolve) => setTimeout(resolve, TURN_MS))
  }
}

/** Waits until something is so, instead of for how long that takes. */
export async function until(
  isSo: () => boolean,
  limitMs = 15_000
): Promise<void> {
  for (let waited = 0; waited < limitMs; waited += TURN_MS * MIN_TURNS) {
    if (isSo()) return
    await settle()
  }
  if (!isSo()) throw new Error("It never happened")
}
