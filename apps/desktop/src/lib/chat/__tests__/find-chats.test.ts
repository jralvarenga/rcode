import { expect, test } from "bun:test"

import type { ListedChat } from "@/models/chat"

// The store of the chats listens to the window.
Object.assign(globalThis, { window: globalThis })
const { findByTitle } = await import("@/lib/chat/find-chats")

const chats = ["Review the login", "Login bug", "La Sesión expiró"].map(
  (title) => ({ id: title, title }) as ListedChat
)

test("finds chats by the words of their title, those that start with it first", () => {
  const find = (query: string) =>
    findByTitle(chats, query).map(({ title }) => title)
  expect(find("LOGIN")).toEqual(["Login bug", "Review the login"])
  expect(find("login the")).toEqual(["Review the login"])
  expect(find("sesion")).toEqual(["La Sesión expiró"])
  expect(find("EXPIRÓ sesión")).toEqual(["La Sesión expiró"])
  expect(find("")).toEqual([])
})
