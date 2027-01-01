import { describe, expect, test } from "bun:test"
import { House } from "lucide-react"

import {
  groupItems,
  nextTab,
  type PaletteSources,
  readQuery,
} from "@/lib/palette/items"
import type { ListedChat } from "@/models/chat"
import type { MessageMatch } from "@/models/message-search"

function chat(
  id: string,
  title: string,
  more: Partial<ListedChat> = {}
): ListedChat {
  return { id, title, updatedAt: new Date(0), folder: undefined, ...more }
}

function match(chatId: string): MessageMatch {
  return {
    chatId,
    turnId: "t",
    position: 0,
    source: "agent",
    sentAt: new Date(0),
    snippet: [],
    hits: 1,
  }
}

const action = { icon: House, run: () => {} }

function sources(more: Partial<PaletteSources> = {}): PaletteSources {
  return {
    chats: [],
    matches: [],
    projects: [],
    savedProjects: [],
    pullRequests: [],
    issues: [],
    actions: [
      { ...action, id: "new", title: "New chat", isSuggested: true },
      { ...action, id: "usage", title: "Usage", keywords: "tokens cost" },
    ],
    ...more,
  }
}

/** The ids of each group, by its heading. */
function list(...args: Parameters<typeof groupItems>) {
  return Object.fromEntries(
    groupItems(...args).map(({ heading, items }) => [
      heading,
      items.map(({ id }) => id),
    ])
  )
}

describe("groupItems", () => {
  test("starts with the last chats, without the current or archived ones", () => {
    const chats = [
      chat("a", "Open now"),
      chat("b", "Last"),
      chat("c", "Old", { archivedAt: new Date(1) }),
    ]
    expect(list("all", "", sources({ chats, currentId: "a" }))).toEqual({
      Recents: ["chat:b"],
      Actions: ["action:new"],
    })
  })

  test("finds the current chat and the archived ones, those last", () => {
    const chats = [
      chat("c", "Sidebar", { archivedAt: new Date(1) }),
      chat("a", "The sidebar row"),
      chat("b", "Home", { branch: "fix/sidebar" }),
    ]
    expect(list("all", "sidebar", sources({ chats, currentId: "a" }))).toEqual({
      Chats: ["chat:a", "chat:b", "chat:c"],
    })
  })

  test("leaves out messages of chats no list has", () => {
    const found = sources({
      chats: [chat("a", "One")],
      matches: [match("gone"), match("a")],
    })
    expect(list("all", "word", found)).toEqual({ Messages: ["message:a"] })
    expect(list("messages", "", found)).toEqual({})
  })

  test("a tab shows only its kind, and all of it before a search", () => {
    expect(list("actions", "", sources())).toEqual({
      Actions: ["action:new", "action:usage"],
    })
    expect(list("actions", "cost", sources())).toEqual({
      Actions: ["action:usage"],
    })
    expect(list("projects", "new", sources())).toEqual({})
  })

  test("shows more in a tab than beside the others", () => {
    const chats = Array.from({ length: 20 }, (_, at) => chat(`${at}`, "Same"))
    expect(list("all", "same", sources({ chats })).Chats).toHaveLength(6)
    expect(list("chats", "same", sources({ chats })).Chats).toHaveLength(20)
  })
})

test("a > asks for actions only", () => {
  expect(readQuery(" > new ")).toEqual({ query: "new", isActionsOnly: true })
  expect(readQuery("a > b")).toEqual({ query: "a > b", isActionsOnly: false })
})

test("the tabs go around", () => {
  expect(nextTab("all", -1)).toBe("actions")
  expect(nextTab("actions", 1)).toBe("all")
})
