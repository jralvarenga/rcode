/**
 * Gets what a command sends while it runs, one message after another. It works
 * the same whether the command runs in this app or in a server.
 */
export class Channel<T = unknown> {
  onmessage: (message: T) => void

  constructor(onmessage: (message: T) => void = () => undefined) {
    this.onmessage = onmessage
  }
}
