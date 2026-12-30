import { afterAll, beforeEach, expect, test } from "bun:test"

import type { ChatSummary } from "@/models/chat"

/** Stands in for the Rust side, the only part that isn't ours to run here. */
const calls: { command: string; args: Record<string, unknown> }[] = []
let failing = ""
const stubs = {
  isTauri: true,
  window: globalThis,
  localStorage: { getItem: () => null, setItem: () => undefined },
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: clearTimeout,
  __TAURI_INTERNALS__: {
    transformCallback: () => 0,
    unregisterCallback: () => undefined,
    invoke: async (command: string, args: Record<string, unknown>) => {
      if (command === failing) throw new Error("The disk is full.")
      calls.push({ command, args })
      return null
    },
  },
}
const originals = Object.keys(stubs).map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
)
Object.assign(globalThis, stubs)
afterAll(() => {
  for (const [name, original] of originals) {
    if (original) Object.defineProperty(globalThis, name, original)
    else Reflect.deleteProperty(globalThis, name)
  }
})
const { useChatStore } = await import("@/lib/chat/store")
const {
  addToGroup,
  createGroup,
  deleteGroup,
  editGroup,
  loadGroups,
  moveGroup,
  removeFromGroup,
  useGroupStore,
} = await import("@/lib/chat/groups")

const called = (name: string) =>
  calls.filter(({ command }) => command === name).map(({ args }) => args)
const groupOf = (id: string) => useChatStore.getState().saved[id]?.groupId

function saved(id: string, more: Partial<ChatSummary> = {}): ChatSummary {
  return { id, title: id, folder: undefined, updatedAt: new Date(1), ...more }
}

beforeEach(() => {
  calls.length = 0
  failing = ""
  useGroupStore.setState({ groups: [] })
  useChatStore.setState({
    chats: {},
    drafts: {},
    saved: {
      a: saved("a"),
      b: saved("b"),
      task: saved("task", {
        delegation: { parentId: "a" } as ChatSummary["delegation"],
      }),
      side: saved("side", { sideOf: { chatId: "a" } }),
      old: saved("old", { archivedAt: new Date(2) }),
    },
  })
})

test("a new group is saved first, and only chats of their own join it", async () => {
  const id = await createGroup({
    name: "  Launch ",
    color: "teal",
    chatIds: ["a", "task", "side", "old", "gone"],
  })
  const [save] = called("save_chat_group")
  const { data } = (save?.group ?? { data: "{}" }) as { data: string }
  expect(JSON.parse(data)).toMatchObject({
    id,
    name: "Launch",
    color: "teal",
    order: 0,
  })
  expect(useGroupStore.getState().groups.map(({ name }) => name)).toEqual([
    "Launch",
  ])
  expect(groupOf("a")).toBe(id)
  for (const other of ["task", "side", "old"]) {
    expect(groupOf(other)).toBeUndefined()
  }
})

test("a group without a name, or that couldn't be saved, isn't made", async () => {
  await expect(createGroup({ name: " \n", chatIds: ["a"] })).rejects.toThrow(
    "name"
  )
  failing = "save_chat_group"
  await expect(createGroup({ name: "Work", chatIds: ["a"] })).rejects.toThrow(
    "disk is full"
  )
  expect(useGroupStore.getState().groups).toEqual([])
  expect(groupOf("a")).toBeUndefined()
})

test("deleting a group keeps its chats, out of any group", async () => {
  const id = await createGroup({ name: "Work", chatIds: ["a", "b"] })
  await deleteGroup(id)
  expect(called("delete_chat_group")).toEqual([{ id }])
  expect(useGroupStore.getState().groups).toEqual([])
  expect(Object.keys(useChatStore.getState().saved)).toContain("a")
  expect(groupOf("a")).toBeUndefined()
  expect(groupOf("b")).toBeUndefined()
})

test("chats move between groups, and out of them", async () => {
  const work = await createGroup({ name: "Work", chatIds: ["a"] })
  const home = await createGroup({ name: "Home", chatIds: [] })
  addToGroup(["a", "b"], home)
  expect([groupOf("a"), groupOf("b")]).toEqual([home, home])
  removeFromGroup(["a"])
  expect(groupOf("a")).toBeUndefined()
  await deleteGroup(work)
  expect(() => addToGroup(["a"], work)).toThrow("doesn’t exist")
})

test("groups are renamed, recolored and reordered", async () => {
  const one = await createGroup({ name: "One", color: "red", chatIds: [] })
  const two = await createGroup({ name: "Two", chatIds: [] })
  await editGroup(one, { name: "First", color: null })
  await moveGroup(two, 0)
  expect(
    useGroupStore.getState().groups.map(({ name, color }) => [name, color])
  ).toEqual([
    ["Two", undefined],
    ["First", undefined],
  ])
  await expect(editGroup(one, { name: "" })).rejects.toThrow("name")
})

test("saved groups that can't be read are left out, and newer ones win", async () => {
  const made = await createGroup({ name: "Made now", chatIds: [] })
  loadGroups([
    { data: "{not json" },
    { data: JSON.stringify({ id: "bad id!", name: "x", order: 0 }) },
    {
      data: JSON.stringify({
        id: made,
        name: "Older copy",
        order: 5,
        createdAt: 1,
      }),
    },
    {
      data: JSON.stringify({
        id: "kept",
        name: "Kept",
        color: "not-a-color",
        order: 1,
        createdAt: 1,
      }),
    },
  ])
  expect(
    useGroupStore
      .getState()
      .groups.map(({ id, name, color }) => [id, name, color])
  ).toEqual([
    [made, "Made now", undefined],
    ["kept", "Kept", undefined],
  ])
})
