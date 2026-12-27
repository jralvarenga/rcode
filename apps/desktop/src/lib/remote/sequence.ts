/**
 * Numbers everything apps are told. They start at the time, so they keep going
 * up after a restart and an app never takes something new for something old.
 */
let last = Date.now()

/** Names this run of rcode, so apps read everything again after a restart. */
export const eventLogId = crypto.randomUUID()

export function nextSequence(): number {
  last += 1
  return last
}

export function lastSequence(): number {
  return last
}
