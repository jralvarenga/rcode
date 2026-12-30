import type { DeviceButton } from "@/models/device"

export type KeyInput =
  { kind: "text"; text: string } | { kind: "press"; button: DeviceButton }

/** Characters typed this close together go to the device as one text. */
const JOIN_MS = 500

/**
 * Sends a screen's keys one at a time, in the order they were typed, since
 * each one is a command of its own and a later one could arrive first.
 * One that fails is told and the rest go on.
 */
export class KeyQueue {
  private waiting: KeyInput[] = []
  private lastAt = Number.NEGATIVE_INFINITY
  private isSending = false
  private generation = 0

  private readonly send: (input: KeyInput) => Promise<void>
  private readonly onError: (error: unknown) => void
  private readonly now: () => number

  constructor(
    send: (input: KeyInput) => Promise<void>,
    onError: (error: unknown) => void,
    now: () => number = Date.now
  ) {
    this.send = send
    this.onError = onError
    this.now = now
  }

  push(input: KeyInput): void {
    const last = this.waiting.at(-1)
    const at = this.now()
    if (
      input.kind === "text" &&
      last?.kind === "text" &&
      at - this.lastAt <= JOIN_MS
    ) {
      last.text += input.text
    } else {
      this.waiting.push({ ...input })
    }
    this.lastAt = at
    void this.drain()
  }

  /** Drops what waits, when the device or its screen changed. */
  clear(): void {
    this.waiting = []
    this.generation += 1
  }

  get size(): number {
    return this.waiting.length
  }

  private async drain(): Promise<void> {
    if (this.isSending) return
    this.isSending = true
    const generation = this.generation
    try {
      while (generation === this.generation) {
        const next = this.waiting.shift()
        if (!next) break
        try {
          await this.send(next)
        } catch (error) {
          this.onError(error)
        }
      }
    } finally {
      this.isSending = false
    }
    // What was typed after a clear goes on.
    if (generation !== this.generation && this.waiting.length) {
      void this.drain()
    }
  }
}
