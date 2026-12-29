import { expect, test } from "bun:test"

import { joinMessage, splitMessage, splitPath } from "@/lib/git/message"

test("a message goes apart into its first line and body, and back", () => {
  const message = "Add coupons\n\n- `total()` takes one\n\n## Notes\n\nNone"
  const parts = splitMessage(message)
  expect(parts).toEqual({
    title: "Add coupons",
    body: "- `total()` takes one\n\n## Notes\n\nNone",
  })
  expect(joinMessage(parts)).toBe(message)
})

test("an empty message stays empty, so it's written while committing", () => {
  expect(joinMessage({ title: " ", body: "\n" })).toBe("")
  expect(joinMessage({ title: "Only this", body: "" })).toBe("Only this")
})

test("a path goes apart into its folder and name", () => {
  expect(splitPath("src/lib/cart.ts")).toEqual({
    folder: "src/lib/",
    name: "cart.ts",
  })
  expect(splitPath("README.md")).toEqual({ folder: "", name: "README.md" })
})
