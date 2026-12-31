import { describe, expect, test } from "bun:test"
import { House, Settings2 } from "lucide-react"

import type { PaletteItem } from "@/lib/palette/items"
import { isSamePaletteItem, isSameWords } from "@/lib/palette/same-item"

const chat = { id: "a", title: "A", updatedAt: new Date(0), folder: undefined }

function action(more: { title?: string; icon?: typeof House } = {}) {
  return {
    id: "settings",
    kind: "actions",
    action: {
      id: "settings",
      title: more.title ?? "Settings",
      icon: more.icon ?? House,
      run: () => {},
    },
  } satisfies PaletteItem
}

describe("isSamePaletteItem", () => {
  test("keeps an action that was only made again", () => {
    expect(isSamePaletteItem(action(), action())).toBe(true)
  })

  test("sees an action that shows something else", () => {
    expect(isSamePaletteItem(action(), action({ title: "Open" }))).toBe(false)
    expect(isSamePaletteItem(action(), action({ icon: Settings2 }))).toBe(false)
  })

  test("compares chats by the chat they show", () => {
    const item: PaletteItem = { id: "a", kind: "chats", chat }
    expect(isSamePaletteItem(item, { ...item })).toBe(true)
    expect(isSamePaletteItem(item, { ...item, chat: { ...chat } })).toBe(false)
  })
})

describe("isSameWords", () => {
  test("compares the words, not the list", () => {
    expect(isSameWords(["a", "b"], ["a", "b"])).toBe(true)
    expect(isSameWords(["a"], ["a", "b"])).toBe(false)
  })
})
