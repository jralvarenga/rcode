import { expect, test } from "bun:test"

import { keepNote, readNote } from "@/lib/workflows/notes"

test("keeps the note of each approval until it's emptied", () => {
  keepNote("run", "first", "Only the tests")
  expect(readNote("run", "first")).toBe("Only the tests")
  expect(readNote("run", "second")).toBe("")
  keepNote("run", "first", "")
  expect(readNote("run", "first")).toBe("")
})
