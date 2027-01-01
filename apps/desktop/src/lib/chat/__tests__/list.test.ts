import { expect, test } from "bun:test"

// What it imports listens to the window.
Object.assign(globalThis, {
  window: globalThis,
  addEventListener: () => undefined,
})
const {
  findBusy,
  flattenChats,
  groupAtWork,
  groupChats,
  listActive,
  listDraft,
  orderChats,
  searchChats,
  splitAway,
} = await import("@/lib/chat/list")

const at = (minute: number) => new Date(2026, 0, 1, 0, minute)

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
    icon: { kind: "symbol", name: "box", color: "gray" } as const,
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

test("one list holds the chats of every project, the pinned first", () => {
  const chat = (id: string, minute: number, more = {}) => ({
    id,
    title: id,
    folder: undefined,
    updatedAt: at(minute),
    ...more,
  })
  const listed = groupChats(
    [
      chat("a", 1, { folder: "/work/app", isPinned: true }),
      chat("b", 2),
      chat("c", 4, { folder: "/work/api" }),
      chat("d", 3, { folder: "/work/app" }),
      chat("e", 5, { settledAt: at(6) }),
      // Snoozed ones are in their own section, never in the list too.
      chat("f", 7, { folder: "/work/app", snoozedUntil: at(60) }),
      chat("g", 8, { sideOf: { chatId: "b" } }),
    ],
    [],
    []
  )
  expect(flattenChats(listed).map(({ id }) => id)).toEqual(["a", "c", "d", "b"])
  expect(listed.snoozed.map(({ id }) => id)).toEqual(["f"])
})

test("pinned chats go first, then those at work, then the rest", () => {
  const chat = (id: string, more = {}) => ({
    id,
    title: id,
    folder: undefined,
    updatedAt: at(1),
    ...more,
  })
  const ordered = orderChats([
    chat("a"),
    chat("b", { activity: "watching" }),
    chat("c", { activity: "waiting" }),
    chat("d", { isPinned: true }),
    chat("e", { activity: "running" }),
    chat("f", { isPinned: true, activity: "running" }),
  ])
  expect(ordered.map(({ id }) => id).join("")).toBe("dfceab")
})

test("chats at work are grouped by project, and the rest stay on their own", () => {
  const chat = (id: string, minute: number, folder?: string, more = {}) => ({
    id,
    title: id,
    folder,
    updatedAt: at(minute),
    ...more,
  })
  const running = { activity: "running" as const }
  const list = (chats: ReturnType<typeof chat>[]) => {
    const groups = groupChats(chats, [], [])
    const { chats: listed, groupOf } = groupAtWork(
      orderChats(flattenChats(groups)),
      groups.projects
    )
    return listed.map(({ id }) => [id, groupOf.get(id)?.name])
  }
  expect(
    list([
      chat("app-1", 9, "/w/app", running),
      chat("api", 8, "/w/api", running),
      chat("loose", 7, undefined, running),
      chat("app-2", 6, "/w/app", { activity: "waiting" }),
      chat("app-done", 20, "/w/app"),
      chat("pinned", 1, "/w/app", { ...running, isPinned: true }),
    ])
  ).toEqual([
    ["pinned", undefined],
    ["app-1", "app"],
    ["app-2", "app"],
    ["api", "api"],
    ["loose", undefined],
    ["app-done", undefined],
  ])
  // One in a chat group shows there, so it isn't under its project too.
  const both = groupChats(
    [
      chat("in", 9, "/w/app", { ...running, groupId: "g" }),
      chat("out", 8, "/w/app", running),
    ],
    [],
    []
  )
  const { groupOf } = groupAtWork(
    flattenChats(both),
    both.projects,
    ({ groupId }) => groupId === "g"
  )
  expect([...groupOf.keys()]).toEqual(["out"])
  expect(list([chat("a", 1, "/w/app"), chat("b", 2, "/w/app")])).toEqual([
    ["b", undefined],
    ["a", undefined],
  ])
})

test("snoozed chats, until a time or a reset, are apart from the settled", () => {
  const chat = (
    id: string,
    limit?: { resetsAt: number; isOver?: boolean },
    snoozedUntil?: Date
  ) => ({
    id,
    title: id,
    folder: undefined,
    updatedAt: at(1),
    limit: limit && { ...limit, isSnoozed: true },
    snoozedUntil,
  })
  const { snoozed, settled } = splitAway({
    settled: [
      chat("a"),
      chat("b", { resetsAt: at(9).getTime() }),
      chat("c", { resetsAt: at(5).getTime() }),
      chat("d", { resetsAt: at(1).getTime(), isOver: true }),
    ],
    snoozed: [chat("e", undefined, at(7)), chat("f", undefined, at(2))],
  })
  expect(snoozed.map(({ id }) => id)).toEqual(["f", "c", "e", "b"])
  expect(settled.map(({ id }) => id)).toEqual(["a", "d"])
})

test("a search needs every word, in the title, project or branch", () => {
  const chats = [
    { id: "a", title: "Fix login", folder: "/work/api", updatedAt: at(1) },
    {
      id: "b",
      title: "Fix header",
      folder: "/work/web",
      branch: "feat/login",
      updatedAt: at(1),
    },
    { id: "c", title: "Notes", folder: undefined, updatedAt: at(1) },
  ]
  const find = (query: string) =>
    searchChats(chats, query, []).map(({ id }) => id)
  expect(find("LOGIN")).toEqual(["a", "b"])
  expect(find(" fix  web ")).toEqual(["b"])
  expect(find("")).toEqual(["a", "b", "c"])
  expect(find("nothing")).toEqual([])
})

test("snoozed chats leave their section, the first to come back first", () => {
  const chat = (id: string, more = {}) => ({
    id,
    title: id,
    folder: "/work/app",
    updatedAt: at(1),
    ...more,
  })
  const chats = [
    chat("a"),
    chat("b", { snoozedUntil: at(30), isPinned: true }),
    chat("c", { snoozedUntil: at(20), folder: undefined }),
    chat("d", { snoozedUntil: at(10), activity: "running" as const }),
    // Settling or archiving ends a snooze, so neither shows as one.
    chat("e", { snoozedUntil: at(5), settledAt: at(2) }),
    chat("f", { snoozedUntil: at(5), archivedAt: at(2) }),
  ]
  const active = groupChats(chats, [], [])
  const ids = (list: { id: string }[] | undefined) => list?.map(({ id }) => id)
  expect(ids(active.projects[0]?.recentChats)).toEqual(["a"])
  expect(ids(active.projects[0]?.snoozedChats)).toEqual(["d", "b"])
  expect(active.chats).toEqual([])
  expect(ids(active.snoozed)).toEqual(["d", "c", "b"])
  expect(ids(active.settled)).toEqual(["e"])
})

const { listDrafts } = await import("@/lib/chat/list")

function written(text: string, minute: number) {
  return { text, attachments: [], updatedAt: at(minute).getTime() }
}

test("keeps the open draft's place and row while it's written", () => {
  const heldAt = new Map<string, number>()
  const listing = { isSent: () => false, openId: "a", heldAt }
  const first = listDrafts({ a: written("Idea", 1) }, listing)
  const typed = listDrafts({ a: written("Idea", 5) }, listing)
  expect(JSON.stringify(typed)).toBe(JSON.stringify(first))
  expect(typed[0]?.updatedAt).toEqual(at(1))
})

test("moves a draft up once the person leaves it", () => {
  const heldAt = new Map<string, number>()
  const drafts = { a: written("Idea", 1) }
  listDrafts(drafts, { isSent: () => false, openId: "a", heldAt })
  const left = listDrafts(
    { a: written("Idea", 5) },
    { isSent: () => false, heldAt }
  )
  expect(left[0]?.updatedAt).toEqual(at(5))
  expect(heldAt.size).toBe(0)
})

test("a sent chat's draft only says it has one, whatever is written", () => {
  const listing = { isSent: () => true, heldAt: new Map<string, number>() }
  const before = listDrafts({ a: written("one", 1) }, listing)
  const after = listDrafts({ a: written("one two", 2) }, listing)
  expect(JSON.stringify(after)).toBe(JSON.stringify(before))
  expect(after.map(({ id }) => id)).toEqual(["a"])
})

test("leaves out the draft New chat is writing, and empty ones", () => {
  const rows = listDrafts(
    { a: written("Idea", 1), b: written("Other", 2), c: written(" ", 3) },
    { isSent: () => false, hiddenId: "a", heldAt: new Map() }
  )
  expect(rows.map(({ id }) => id)).toEqual(["b"])
})
