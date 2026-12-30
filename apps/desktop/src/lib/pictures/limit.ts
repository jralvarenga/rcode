/** Runs at most `most` of the jobs it's given at a time, in their order. */
export function limitTo(most: number) {
  const waiting: (() => void)[] = []
  let running = 0
  return async <T>(job: () => Promise<T>): Promise<T> => {
    // Whoever ends hands its place on, so nobody new gets in before.
    if (running >= most) {
      await new Promise<void>((resolve) => waiting.push(resolve))
    } else running += 1
    try {
      return await job()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else running -= 1
    }
  }
}
