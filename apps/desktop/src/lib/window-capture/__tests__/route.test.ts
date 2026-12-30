import { expect, test } from "bun:test"

import { captureDestination } from "@/lib/window-capture/route"

test("capture follows the pop-out the person last worked in", () => {
  expect(captureDestination("draft", "main", "pop-out")).toEqual({
    chatId: "pop-out",
    isNew: false,
  })
})

test("capture uses the main chat or the existing New chat draft", () => {
  expect(captureDestination("draft", "main", null)).toEqual({
    chatId: "main",
    isNew: false,
  })
  expect(captureDestination("draft")).toEqual({
    chatId: "draft",
    isNew: true,
  })
})
