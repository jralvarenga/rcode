import { expect, test } from "bun:test"

import { findAppIcon } from "../app-icon"

test("finds an app's mark by its name", () => {
  expect(findAppIcon("Claude Code (rcode)")).toEqual({ agent: "claude" })
  expect(findAppIcon("Claude Code in Cursor")).toEqual({ agent: "claude" })
  expect(findAppIcon("Codex")).toEqual({ agent: "openai" })
  expect(findAppIcon("ChatGPT")).toEqual({ agent: "openai" })
  expect(findAppIcon("Visual Studio Code")).toEqual({ editor: "vsCode" })
})

test("an app it doesn't know has none", () => {
  expect(findAppIcon("Localized")).toBeUndefined()
  expect(findAppIcon("Precursor")).toBeUndefined()
})
