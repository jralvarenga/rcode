type Input = { kind: string | undefined; run: () => Promise<unknown> }

/**
 * Sends what the person does in a page one at a time and in order, since
 * commands can overtake each other. While one is on its way, moves and
 * scrolls that follow each other become the last of them.
 */
export function createInputQueue(
  onError: (error: unknown) => void
): (run: Input["run"], kind?: string) => void {
  const waiting: Input[] = []
  let isSending = false

  async function send(): Promise<void> {
    isSending = true
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      await next.run().catch(onError)
    }
    isSending = false
  }

  return (run, kind) => {
    const last = waiting.at(-1)
    if (kind !== undefined && last?.kind === kind) last.run = run
    else waiting.push({ kind, run })
    if (!isSending) void send()
  }
}
