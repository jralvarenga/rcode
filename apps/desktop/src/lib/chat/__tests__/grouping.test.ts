import { expect, test } from "bun:test"

import type { ListedChat } from "@/models/chat"
import type { ChatGroup } from "@/models/chat-group"
import type { ListedProject } from "@/models/project"

// What it imports listens to the window.
Object.assign(globalThis, {
  window: globalThis,
  addEventListener: () => undefined,
})
const {
  arrangeByProject,
  arrangeChats,
  canJoinGroup,
  entryChats,
  groupName,
  nextOrder,
  reorderGroups,
} = await import("@/lib/chat/grouping")

const at = (minute: number) => new Date(2026, 0, 1, 0, minute)

function chat(id: string, more: Partial<ListedChat> = {}): ListedChat {
  return { id, title: id, folder: undefined, updatedAt: at(1), ...more }
}

function group(id: string, order: number, more: Partial<ChatGroup> = {}) {
  return { id, name: id, order, createdAt: order, ...more }
}

const ids = (chats: readonly ListedChat[]) => chats.map(({ id }) => id)

test("a group name is one trimmed line of at most 80 characters", () => {
  expect(groupName("  Launch\n\tweek \u0007 ")).toBe("Launch week")
  expect(groupName(" \n ")).toBeUndefined()
  expect(groupName("é".repeat(100))).toHaveLength(80)
})

test("tasks, side chats and drafts can't be in a group", () => {
  expect(canJoinGroup(chat("a"))).toBe(true)
  expect(canJoinGroup(chat("b", { isUnsent: true }))).toBe(false)
  expect(canJoinGroup(chat("c", { sideOf: { chatId: "a" } }))).toBe(false)
  expect(
    canJoinGroup(
      chat("d", {
        delegation: { parentId: "a" } as ListedChat["delegation"],
      })
    )
  ).toBe(false)
})

test("groups go above the loose chats, and a pinned chat keeps its group with the pinned", () => {
  const chats = [
    chat("pinned", { isPinned: true }),
    chat("one", { groupId: "work" }),
    chat("two"),
    chat("three", { groupId: "home" }),
    chat("four", { groupId: "work", isPinned: true }),
  ]
  const entries = arrangeChats(chats, [group("home", 1), group("work", 0)])
  expect(
    entries.map((entry) =>
      entry.kind === "chat"
        ? entry.chat.id
        : `${entry.group.id}:${ids(entry.chats)}`
    )
  ).toEqual(["work:one,four", "pinned", "home:three", "two"])
  expect(ids(entryChats(entries))).toEqual([
    "one",
    "four",
    "pinned",
    "three",
    "two",
  ])
})

test("a group without chats in the list, or that's gone, isn't shown", () => {
  const entries = arrangeChats(
    [chat("a", { groupId: "gone" }), chat("b")],
    [group("empty", 0)]
  )
  expect(entries.map(({ kind }) => kind)).toEqual(["chat", "chat"])
})

test("reordering numbers the groups again and returns only the changed ones", () => {
  const groups = [group("a", 0), group("b", 1), group("c", 2)]
  expect(reorderGroups(groups, "c", 0)).toEqual([
    { ...group("c", 2), order: 0 },
    { ...group("a", 0), order: 1 },
    { ...group("b", 1), order: 2 },
  ])
  expect(reorderGroups(groups, "a", 9).map(({ id }) => id)).toEqual([
    "b",
    "c",
    "a",
  ])
  expect(reorderGroups(groups, "a", 0)).toEqual([])
  expect(reorderGroups(groups, "missing", 0)).toEqual([])
})

test("a new group goes after the others", () => {
  expect(nextOrder([])).toBe(0)
  expect(nextOrder([group("a", 4), group("b", 1)])).toBe(5)
})

test("by project, pinned and grouped chats stay above, and those of none go last", () => {
  const project = (id: string, chats: ListedChat[]): ListedProject => ({
    id,
    name: id,
    icon: { kind: "symbol", name: "box", color: "blue" },
    folders: [`/w/${id}`],
    createdAt: 0,
    recentChats: chats,
    settledChats: [],
    snoozedChats: [],
    isSaved: true,
  })
  const alone = chat("alone")
  const pinned = chat("pinned", { isPinned: true })
  const grouped = chat("grouped", { groupId: "work" })
  const [one, two, three] = [chat("one"), chat("two"), chat("three")]
  const entries = arrangeByProject(
    [pinned, alone, two, one, three, grouped],
    [group("work", 0)],
    [
      project("app", [pinned, one, three]),
      project("empty", []),
      project("api", [two, grouped]),
    ]
  )
  expect(
    entries.map((entry) =>
      entry.kind === "chat"
        ? entry.chat.id
        : [
            entry.kind === "group" ? entry.group.id : entry.project?.id,
            ids(entry.chats),
          ]
    )
  ).toEqual([
    "pinned",
    ["work", ["grouped"]],
    ["api", ["two"]],
    ["app", ["one", "three"]],
    [undefined, ["alone"]],
  ])
})
