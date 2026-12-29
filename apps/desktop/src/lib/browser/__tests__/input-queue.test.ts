import { expect, test } from "bun:test"

import { createInputQueue } from "@/lib/browser/input-queue"

const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

test("input goes in order, and moves that wait become the last one", async () => {
  const sent: string[] = []
  let release = () => {}
  const queue = createInputQueue(() => {})
  const send = (name: string) => async () => {
    sent.push(name)
  }
  queue(
    () =>
      new Promise<void>((resolve) => {
        sent.push("press")
        release = resolve
      })
  )
  queue(send("move 1"), "move")
  queue(send("move 2"), "move")
  queue(send("release"))
  queue(send("move 3"), "move")
  await settle()
  expect(sent).toEqual(["press"])
  release()
  await settle()
  expect(sent).toEqual(["press", "move 2", "release", "move 3"])
})

test("one that fails is told and doesn't stop the next", async () => {
  const errors: unknown[] = []
  const sent: string[] = []
  const queue = createInputQueue((error) => errors.push(error))
  queue(() => Promise.reject(new Error("gone")))
  queue(async () => sent.push("next"))
  await settle()
  expect(errors).toHaveLength(1)
  expect(sent).toEqual(["next"])
})
