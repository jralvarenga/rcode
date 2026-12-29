import { expect, test } from "bun:test"

import { Turns } from "@/lib/browser/turns"

test("an action that couldn't start in time never runs, and the next one does", async () => {
  const turns = new Turns()
  const ran: string[] = []
  let finish = () => {}
  const first = turns.run(async () => {
    ran.push("first")
    await new Promise<void>((done) => {
      finish = done
    })
  }, Date.now() + 1000)
  const late = turns.run(async () => {
    ran.push("late")
  }, Date.now() + 10)
  await expect(late).rejects.toThrow("still busy")
  finish()
  await first
  const next = turns.run(async () => ran.push("next"), Date.now() + 1000)
  await next
  expect(ran).toEqual(["first", "next"])
})

test("an action that fails doesn't hold back the next one", async () => {
  const turns = new Turns()
  const by = Date.now() + 1000
  const failed = turns.run(async () => {
    throw new Error("gone")
  }, by)
  const next = turns.run(async () => "done", by)
  await expect(failed).rejects.toThrow("gone")
  expect(await next).toBe("done")
})
