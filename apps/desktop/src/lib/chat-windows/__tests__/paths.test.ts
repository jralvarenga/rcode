import { describe, expect, test } from "bun:test"

import { chatOfPath } from "@/lib/chat-windows/paths"

describe("chatOfPath", () => {
  test("reads a chat's address", () => {
    expect(chatOfPath("/chats/3f2a-9c")).toBe("3f2a-9c")
    expect(chatOfPath("/chats/3f2a-9c/")).toBe("3f2a-9c")
  })

  test("leaves other pages to the main window", () => {
    expect(chatOfPath("/")).toBeUndefined()
    expect(chatOfPath("/new")).toBeUndefined()
    expect(chatOfPath("/agents/3f2a/sub")).toBeUndefined()
    expect(chatOfPath("/chats/3f2a/extra")).toBeUndefined()
    expect(chatOfPath("/chats/%E0%A4%A")).toBeUndefined()
  })
})
