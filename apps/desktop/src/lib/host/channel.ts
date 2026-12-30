/**
 * Gets what a command sends while it runs, one message after another. It works
 * the same whether the command runs in this app or in a server.
 */
export class Channel<T = unknown> {
  private cleanup: (() => void) | undefined
  onmessage: (message: T) => void

  /** Releases a WebSocket subscription once its producer has stopped. */
  dispose(): void {
    this.cleanup?.()
    this.cleanup = undefined
  }

  setCleanup(cleanup: () => void): void {
    this.cleanup = cleanup
  }

  constructor(onmessage: (message: T) => void = () => undefined) {
    this.onmessage = onmessage
  }
}
