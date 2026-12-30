import { expect, test } from "bun:test"

import { type KeyInput, KeyQueue } from "@/lib/devices/key-queue"

/** A device that takes each input when the test says so. */
function device() {
  const sent: KeyInput[] = []
  const pending: (() => void)[] = []
  const errors: unknown[] = []
  let failNext = false
  let time = 0
  const queue = new KeyQueue(
    (input) =>
      new Promise<void>((resolve, reject) => {
        sent.push(structuredClone(input))
        const fail = failNext
        failNext = false
        pending.push(() => (fail ? reject(new Error("unplugged")) : resolve()))
      }),
    (error) => errors.push(error),
    () => time
  )
  const settle = async () => {
    pending.shift()?.()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return {
    queue,
    sent,
    errors,
    settle,
    wait: (ms: number) => {
      time += ms
    },
    failNext: () => {
      failNext = true
    },
  }
}

test("keys go out one at a time, in order, with close characters joined", async () => {
  const { queue, sent, settle } = device()
  queue.push({ kind: "text", text: "h" })
  queue.push({ kind: "text", text: "e" })
  queue.push({ kind: "text", text: "y" })
  queue.push({ kind: "press", button: "enter" })
  queue.push({ kind: "text", text: "!" })
  expect(sent).toEqual([{ kind: "text", text: "h" }])
  await settle()
  expect(sent.at(-1)).toEqual({ kind: "text", text: "ey" })
  await settle()
  await settle()
  await settle()
  expect(sent).toEqual([
    { kind: "text", text: "h" },
    { kind: "text", text: "ey" },
    { kind: "press", button: "enter" },
    { kind: "text", text: "!" },
  ])
})

test("characters typed apart stay apart", async () => {
  const { queue, sent, settle, wait } = device()
  queue.push({ kind: "text", text: "a" })
  queue.push({ kind: "text", text: "b" })
  wait(2000)
  queue.push({ kind: "text", text: "c" })
  await settle()
  await settle()
  await settle()
  expect(sent.map((input) => input.kind === "text" && input.text)).toEqual([
    "a",
    "b",
    "c",
  ])
})

test("a failed key is told and the rest still go", async () => {
  const { queue, sent, errors, settle, failNext } = device()
  failNext()
  queue.push({ kind: "text", text: "a" })
  queue.push({ kind: "press", button: "back" })
  await settle()
  await settle()
  expect(errors).toHaveLength(1)
  expect(sent).toHaveLength(2)
})

test("what waits is dropped when the device or screen changes", async () => {
  const { queue, sent, settle } = device()
  queue.push({ kind: "text", text: "a" })
  queue.push({ kind: "press", button: "back" })
  queue.clear()
  await settle()
  expect(sent).toEqual([{ kind: "text", text: "a" }])
  queue.push({ kind: "text", text: "z" })
  await settle()
  expect(sent.at(-1)).toEqual({ kind: "text", text: "z" })
})
