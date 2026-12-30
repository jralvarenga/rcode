import { expect, test } from "bun:test"

import {
  findBusy,
  groupChats,
  listActive,
  listDraft,
  mergeChats,
} from "@/lib/chat/list"

const at = (minute: number) => new Date(2026, 0, 1, 0, minute)

const noDrafts: ReturnType<typeof draft>[] = []

function draft(id: string, text: string, minute: number, folder?: string) {
  const updatedAt = at(minute).getTime()
  const row = listDraft(id, { text, attachments: [], folder, updatedAt })
  if (!row) throw new Error("It isn't listed")
  return row
}

test("puts chats and drafts under their project, or on their own", () => {
  const { projects, chats } = groupChats(
    [
      { id: "a", title: "A", folder: "/work/app", updatedAt: at(1) },
      { id: "b", title: "B", folder: undefined, updatedAt: at(2) },
      { id: "c", title: "C", folder: "/work/api", updatedAt: at(3) },
    ],
    [draft("d", "\n Idea\nmore", 4, "/work/app"), draft("e", "Alone", 1)],
    []
  )
  expect(projects.map(({ name }) => name)).toEqual(["app", "api"])
  expect(projects[0]?.recentChats.map(({ title }) => title)).toEqual([
    "Idea",
    "A",
  ])
  expect(chats.map(({ id }) => id)).toEqual(["b", "e"])
})

test("pinned chats go first and archived ones have their own view", () => {
  const chat = (id: string, minute: number, more = {}) => ({
    id,
    title: id,
    folder: undefined,
    updatedAt: at(minute),
    ...more,
  })
  const chats = [
    chat("a", 1, { isPinned: true }),
    chat("b", 3),
    chat("c", 2, { archivedAt: at(4) }),
    chat("d", 1, { archivedAt: at(4), folder: "/work/app" }),
    chat("f", 5, { folder: "/work/api" }),
    chat("g", 1, { folder: "/work/api", isPinned: true }),
  ]
  // What was written in an archived chat doesn't bring it back.
  const drafts = [draft("c", "Later", 5), draft("e", "Unsent", 6)]
  const active = groupChats(chats, drafts, [])
  expect(active.chats.map(({ id }) => id)).toEqual(["a", "e", "b"])
  const ids = active.projects.map(({ recentChats }) =>
    recentChats.map(({ id }) => id)
  )
  expect(ids).toEqual([["g", "f"]])

  const archived = groupChats(chats, drafts, [], "archived")
  expect(archived.chats.map(({ id }) => id)).toEqual(["c"])
  expect(archived.projects.map(({ name }) => name)).toEqual(["app"])
  expect(archived.projects[0]?.recentChats.map(({ id }) => id)).toEqual(["d"])
})

test("a sent chat keeps its title, place and folder while it has a draft", () => {
  const { chats } = groupChats(
    [{ id: "a", title: "A", folder: undefined, updatedAt: at(1) }],
    [draft("a", "Follow-up", 9, "/work/app")],
    []
  )
  expect(chats).toHaveLength(1)
  expect(chats[0]).toMatchObject({ title: "A", hasDraft: true })
  expect(chats[0]?.updatedAt).toEqual(at(1))
})

test("a draft without anything in it isn't listed", () => {
  expect(
    listDraft("a", { text: " \n", attachments: [], updatedAt: 0 })
  ).toBeUndefined()
})

test("a project holds the chats of all its folders, and is listed without any", () => {
  const project = (id: string, folders: string[], minute: number) => ({
    id,
    name: id,
    folders,
    createdAt: at(minute).getTime(),
  })
  const saved = [
    project("Empty", ["/w/new"], 5),
    project("Shop", ["/w/web", "/w/api"], 0),
  ]
  const chats = [
    { id: "a", title: "A", folder: "/w/web", updatedAt: at(1) },
    { id: "b", title: "B", folder: "/w/api", updatedAt: at(9) },
    { id: "c", title: "C", folder: "/w/other", updatedAt: at(2) },
  ]
  const { projects } = groupChats(chats, [], saved)
  expect(
    projects.map(({ name, isSaved, recentChats }) => [
      name,
      isSaved,
      recentChats.map(({ id }) => id).join(),
    ])
  ).toEqual([
    ["Shop", true, "b,a"],
    ["Empty", true, ""],
    ["other", false, "c"],
  ])
  expect(groupChats(chats, [], saved, "archived").projects).toEqual([])
})

test("removing a project takes the chats that aren't archived yet", () => {
  const chats = Object.fromEntries(
    [
      { id: "a", folder: "/w/web" },
      { id: "b", folder: "/w/web", archivedAt: at(1) },
      { id: "c", folder: "/w/other" },
      { id: "d", folder: undefined },
    ].map((chat) => [chat.id, { ...chat, title: chat.id, updatedAt: at(0) }])
  )
  const found = listActive(chats, ["/w/web", "/w/api"])
  expect(found.map(({ id }) => id)).toEqual(["a"])
})

test("a chat waiting for an answer comes before one that works", () => {
  const row = { title: "A", folder: undefined, updatedAt: at(0) }
  const idle = { ...row, id: "a" }
  const running = { ...row, id: "b", activity: "running" as const }
  const waiting = { ...row, id: "c", activity: "waiting" as const }
  expect(findBusy([idle, running, waiting])?.id).toBe("c")
  expect(findBusy([idle, running])?.id).toBe("b")
  expect(findBusy([idle])).toBeUndefined()
})

test("settled chats leave the list, until their agent works again", () => {
  const chat = (id: string, settled: number | undefined, more = {}) => ({
    id,
    title: id,
    folder: "/work/app",
    updatedAt: at(1),
    settledAt: settled === undefined ? undefined : at(settled),
    ...more,
  })
  const chats = [
    chat("a", undefined),
    chat("b", 2),
    chat("c", 3),
    chat("d", 4, { folder: undefined }),
    chat("e", 5, { activity: "running" as const }),
    chat("f", 6, { archivedAt: at(7) }),
  ]
  const active = groupChats(chats, [], [])
  const ids = (list: { id: string }[] | undefined) => list?.map(({ id }) => id)
  expect(ids(active.projects[0]?.recentChats)).toEqual(["a", "e"])
  expect(ids(active.projects[0]?.settledChats)).toEqual(["c", "b"])
  expect(active.chats).toEqual([])
  expect(ids(active.settled)).toEqual(["d", "c", "b"])

  const archived = groupChats(chats, [], [], "archived")
  expect(ids(archived.projects[0]?.recentChats)).toEqual(["f"])
})

test("a project whose chats are all settled is still listed", () => {
  const { projects } = groupChats(
    [
      {
        id: "a",
        title: "A",
        folder: "/work/app",
        updatedAt: at(1),
        settledAt: at(2),
      },
    ],
    [],
    []
  )
  expect(projects.map(({ name }) => name)).toEqual(["app"])
})

test("the sidebar groups chats by project, and mixes in the loose ones", () => {
  const chat = (id: string, minute: number, folder?: string, more = {}) => ({
    id,
    title: id,
    folder,
    updatedAt: at(minute),
    ...more,
  })
  const project = {
    id: "unused",
    name: "unused",
    folders: ["/w/unused"],
    createdAt: at(50).getTime(),
  }
  const settledAt = at(9)
  const merge = (chats: ReturnType<typeof chat>[], drafts = noDrafts) => {
    const groups = groupChats(chats, drafts, [project])
    return mergeChats(groups.projects, groups.chats).map((entry) =>
      entry.kind === "chat"
        ? entry.chat.id
        : [entry.project.name, ...entry.project.recentChats.map(({ id }) => id)]
    )
  }
  expect(
    merge([
      chat("a", 1, "/w/app"),
      chat("b", 5, "/w/app"),
      chat("loose", 4),
      chat("c", 3, "/w/api"),
      chat("pinned", 0, undefined, { isPinned: true }),
      chat("done", 8, "/w/done", { settledAt }),
      chat("archived", 8, "/w/old", { archivedAt: at(9) }),
      // Its agent works again, so its project is back.
      chat("working", 2, "/w/back", { settledAt, activity: "running" }),
    ])
  ).toEqual([
    "pinned",
    ["app", "b", "a"],
    "loose",
    ["api", "c"],
    ["back", "working"],
  ])
  // A project pinned by one of its chats goes first too.
  expect(
    merge([chat("x", 9), chat("y", 1, "/w/app", { isPinned: true })])
  ).toEqual([["app", "y"], "x"])
  expect(merge([], [draft("d", "Idea", 1, "/w/unused")])).toEqual([
    ["unused", "d"],
  ])
  expect(merge([])).toEqual([])
})

test("a task shows in the chat that handed it out, and what it needs", () => {
  const row = (id: string, more = {}) => ({
    id,
    title: id,
    folder: undefined,
    updatedAt: at(1),
    ...more,
  })
  const delegation = {
    parentId: "a",
    agent: "openai",
    startedAt: 0,
    isPending: true,
  } as const
  const running = row("task", { delegation, activity: "running" })
  const list = (task: typeof running) => groupChats([row("a"), task], [], [])
  expect(list(running).chats).toMatchObject([{ id: "a", activity: "running" }])
  expect(list(running).tasks.map(({ id }) => id)).toEqual(["task"])
  const waiting = { ...running, activity: "waiting" }
  expect(list(waiting).chats).toMatchObject([{ activity: "waiting" }])
})
