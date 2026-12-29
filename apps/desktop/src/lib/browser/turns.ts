/** Lets an agent's actions in a page happen one after the other. */
export class Turns {
  private last: Promise<void> = Promise.resolve()

  /**
   * Runs one action after the ones before it. One that couldn't start by `by`
   * fails then and never runs, or the agent could ask for it twice.
   */
  run<T>(action: () => Promise<T>, by: number): Promise<T> {
    return new Promise<T>((done, fail) => {
      let isLate = false
      const timer = setTimeout(() => {
        isLate = true
        fail(
          new Error(
            "This tab is still busy with what you asked before, so this didn't run. Try again in a moment."
          )
        )
      }, by - Date.now())
      this.last = this.last.then(async () => {
        clearTimeout(timer)
        if (isLate) return
        try {
          done(await action())
        } catch (error) {
          fail(error)
        }
      })
    })
  }
}
