import { expect, test } from "bun:test"

const kept = new Map<string, string>()
Object.assign(globalThis, {
  window: globalThis,
  localStorage: {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  },
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: clearTimeout,
  __TAURI_INTERNALS__: {
    transformCallback: () => 0,
    unregisterCallback: () => undefined,
    invoke: async () => null,
  },
})

const { nextPassAt, readLastDone, runPass } = await import(
  "@/lib/storage/old-steps"
)

const HOUR = 60 * 60 * 1000

test("the first pass waits a minute after starting", () => {
  expect(nextPassAt(undefined, 1000)).toBe(61_000)
})

test("a pass comes six hours after the last one, even after a restart", () => {
  const lastDone = 100 * HOUR
  expect(nextPassAt(lastDone, lastDone + HOUR)).toBe(lastDone + 6 * HOUR)
  expect(nextPassAt(lastDone, lastDone + 7 * HOUR)).toBe(
    lastDone + 7 * HOUR + 60_000
  )
})

test("when the last pass ended is read back, and nonsense isn't", () => {
  kept.set("rcode-old-steps-done", "1234")
  expect(readLastDone()).toBe(1234)
  kept.set("rcode-old-steps-done", "soon")
  expect(readLastDone()).toBeUndefined()
  kept.delete("rcode-old-steps-done")
  expect(readLastDone()).toBeUndefined()
})

test("a pass goes on from each batch's end and rests nine times its work", async () => {
  const asked: unknown[] = []
  const rests: number[] = []
  const finished = await runPass({
    batch: async (cursor) => {
      asked.push(cursor)
      return asked.length < 3
        ? {
            cursor: { chatId: "a", position: asked.length },
            deleted: 1,
            busyMs: 20,
          }
        : { cursor: null, deleted: 0, busyMs: 1 }
    },
    isStopped: () => false,
    rest: async (ms) => void rests.push(ms),
  })

  expect(finished).toBe(true)
  expect(asked).toEqual([
    null,
    { chatId: "a", position: 1 },
    { chatId: "a", position: 2 },
  ])
  expect(rests).toEqual([180, 180])
})

test("a short batch still rests a little", async () => {
  const rests: number[] = []
  let calls = 0
  await runPass({
    batch: async () =>
      ++calls === 1
        ? { cursor: { chatId: "a", position: 0 }, deleted: 0, busyMs: 1 }
        : { cursor: null, deleted: 0, busyMs: 1 },
    isStopped: () => false,
    rest: async (ms) => void rests.push(ms),
  })

  expect(rests).toEqual([50])
})

test("turning it off stops a pass before its next batch", async () => {
  let isStopped = false
  let calls = 0
  const finished = await runPass({
    batch: async () => {
      calls += 1
      return { cursor: { chatId: "a", position: calls }, deleted: 1, busyMs: 1 }
    },
    isStopped: () => isStopped,
    rest: async () => {
      isStopped = true
    },
  })

  expect(finished).toBe(false)
  expect(calls).toBe(1)
})
