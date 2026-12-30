import { expect, test } from "bun:test"
import { readFile } from "node:fs/promises"

import { OWN_COMMANDS } from "@/lib/host/host"

// Any other command goes to whoever runs the chats, which must never hear
// where the person has accounts.
test("everything about importing sign-ins stays in the desktop app", async () => {
  const desktop = await readFile(
    new URL("../../../../src-tauri/src/desktop.rs", import.meta.url),
    "utf8"
  )
  const commands = [...desktop.matchAll(/browser::import::(\w+),/g)].map(
    ([, name]) => name ?? ""
  )
  expect(commands.length).toBeGreaterThanOrEqual(5)
  expect(commands.filter((name) => !OWN_COMMANDS.has(name))).toEqual([])
})
