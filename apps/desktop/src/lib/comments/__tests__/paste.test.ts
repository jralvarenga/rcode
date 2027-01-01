import { expect, test } from "bun:test"

import { pastedText } from "../paste"

const clipboard = (text: string) => ({ getData: () => text })
const files = [{ name: "shot.png" }, { name: "run.log" }]

test("keeps the text that came with files", () => {
  expect(pastedText(clipboard("See this\nshot.png"), files)).toBe(
    "See this\nshot.png"
  )
})

test("leaves out the names of the files, and nothing at all", () => {
  expect(pastedText(clipboard("shot.png\rrun.log"), files)).toBe("")
  expect(pastedText(clipboard("shot.png"), files)).toBe("")
  expect(pastedText(clipboard(" a.png"), [{ name: " a.png" }])).toBe("")
  expect(pastedText(clipboard(""), files)).toBe("")
})
