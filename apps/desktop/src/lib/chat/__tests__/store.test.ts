import { afterAll, beforeEach, expect, test } from "bun:test"

import type { SessionEvent } from "@/models/agents/session"
import type { ChatModel, Conversation, Prompt } from "@/models/chat"
import type { Watch } from "@/models/watch"

type Call = { command: string; args: Record<string, unknown> }

/** Stands in for the Rust side, the only part that isn't ours to run here. */
const calls: Call[] = []
/** The file that describes the project, when there is one. */
let described: unknown
let contextMap: string | undefined
let sending: Promise<void> | undefined
let current = "main"
/** The worktree git makes, once it's done. */
let making: Promise<unknown> | undefined
let isRepository = true
/** Failures of the next worktrees to be made, one each. */
const worktreeFailures: string[] = []
/** Whether the worktree was gone, so it had to be made again. */
let isRestored = false
/** The pull requests GitHub has for the branches asked about. */
let found: unknown[] = []
const made = {
  path: "/trees/w/rcode-build-it",
  folder: "/trees/w/rcode-build-it",
  branch: "rcode/build-it",
  head: "a1",
  isMain: false,
  isCurrent: false,
  isLocked: false,
  isMissing: false,
  committedAt: null,
  subject: null,
}
const callbacks: ((message: unknown) => void)[] = []
const stubs = {
  isTauri: true,
  window: globalThis,
  localStorage: { getItem: () => null, setItem: () => undefined },
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: clearTimeout,
  __TAURI_INTERNALS__: {
    transformCallback: (callback: (message: unknown) => void) =>
      callbacks.push(callback) - 1,
    unregisterCallback: () => undefined,
    invoke: async (command: string, args: Record<string, unknown>) => {
      calls.push({ command, args })
      if (command === "send_turn") return sending
      if (command === "read_attachment") return new ArrayBuffer(1)
      if (command === "save_attachment") return "copy.txt"
      if (command === "context_for_folder") return contextMap ?? null
      if (command === "project_description") return described
      if (command === "list_worktrees") return isRepository ? [] : null
      if (command === "create_worktree") {
        const failure = worktreeFailures.shift()
        return failure ? Promise.reject(failure) : (making ?? made)
      }
      if (command === "restore_worktree") return isRestored
      if (command === "run_workspace_script")
        return { output: "", success: false, timedOut: false }
      if (command === "pull_requests") return found
      if (command === "switch_branch") {
        current = args.name as string
        return null
      }
      if (command === "workspace_branches" && !isRepository) return null
      if (command === "workspace_branches")
        return {
          current: args.folder === made.folder ? made.branch : current,
          main: null,
          names: [],
        }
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
const {
  closeLeftAgents,
  continueChat,
  editQueued,
  endSession,
  finishQueued,
  resendEdited,
  restore,
  resumeLimited,
  resumeWork,
  sendPrompt,
  steer,
  stop,
  showNewBranch,
  undoTurn,
  useChatStore,
  newAgentNote,
  videoNote,
  watchNote,
} = await import("@/lib/chat/store")
// Nothing was running before.
await closeLeftAgents()
const { branchOff } = await import("@/lib/chat/branch-off")
const { countWork } = await import("@/lib/background/work")
const { finalAnswer } = await import("@/lib/chat/delegates")
const { changeDraft } = await import("@/lib/chat/drafts")
const { usePreferences } = await import("@/lib/chat/preferences")
const {
  changeLimit,
  markChatRead,
  putAwayChats,
  settleChats,
  snoozeChat,
  snoozeChats,
} = await import("@/lib/chat/organize")
const { startSnoozeWakes } = await import("@/lib/chat/snooze-wakes")
const { checkLimits } = await import("@/lib/chat/limit-resets")
const { noteMcpChange } = await import("@/lib/mcp/revision")
const { useProjectStore } = await import("@/lib/projects/store")

const claude = {
  id: "claude:m",
  agent: "claude",
  cliId: "m",
  name: "Opus",
  efforts: [],
} as unknown as ChatModel
const codex: ChatModel = { ...claude, id: "openai:g", agent: "openai" }

function prompt(id: string, model = claude): Prompt {
  return {
    id,
    text: id,
    attachments: [],
    model,
    effort: undefined,
    access: "ask",
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
/** What was sent, without the note every new agent gets about videos. */
const sent = () =>
  calls
    .filter(({ command }) => command === "send_turn")
    .map(({ args }) => String(args.text).replace(`${newAgentNote}\n\n`, ""))
const getChat = () => useChatStore.getState().chats[chat]

/** Its own for each test, since connections outlive the store. */
let chat = ""

const received = new Map<unknown, number>()

/** Reports events as the session that was opened last. */
async function report(...events: SessionEvent[]): Promise<void> {
  const channel = calls.findLast(({ command }) => command === "open_session")
    ?.args.events as { id: number }
  const index = received.get(channel) ?? 0
  received.set(channel, index + 1)
  callbacks[channel.id]?.({ message: { seq: index + 1, events }, index })
  await settle()
}

const end = (outcome: "completed" | "interrupted"): SessionEvent => ({
  type: "turnEnded",
  outcome,
  message: null,
})

beforeEach(() => {
  calls.length = 0
  sending = undefined
  contextMap = undefined
  making = undefined
  isRepository = true
  isRestored = false
  chat = crypto.randomUUID()
  useChatStore.setState({ chats: {} })
  usePreferences.setState({ followUps: "queue" })
})

test("going on with a chat keeps its model and waits for its agent", async () => {
  usePreferences.setState({ followUps: "steer" })
  expect(continueChat(chat, "Explain it")).toBe(false)
  sendPrompt(chat, undefined, prompt("build it", codex))
  await settle()

  expect(continueChat(chat, "Explain it")).toBe(true)
  expect(getChat()?.queue).toMatchObject([
    { text: "Explain it", model: { agent: "openai" }, access: "ask" },
  ])
  expect(calls.some(({ command }) => command === "interrupt_turn")).toBe(false)

  await report(end("completed"))
  expect(sent().at(-1)).toBe("Explain it")
})

test("an imported chat's agent is told about rcode once, without its history", async () => {
  const turn = {
    id: "in-1",
    startedAt: 1,
    prompt: prompt("asked before"),
    model: claude,
    parts: [],
    status: "completed",
  }
  const imported = {
    id: chat,
    title: "Imported",
    updatedAt: new Date(1),
    folder: "/work/app",
    worktree: "/trees/app/a",
    thread: { agent: "claude", id: "s" },
    importedFrom: { agent: "claude", id: "s", turnId: "in-1" },
    turns: [turn],
    queue: [],
    requests: [],
  } as unknown as NonNullable<ReturnType<typeof getChat>>
  useChatStore.setState({ chats: { [chat]: imported } })
  const texts = () =>
    calls
      .filter(({ command }) => command === "send_turn")
      .map(({ args }) => String(args.text))
  const ask = async (id: string) => {
    sendPrompt(chat, "/work/app", prompt(id))
    await settle()
    await report({ type: "started", id: "s" } as never, end("completed"))
  }
  await ask("go on")
  const [first = ""] = texts()
  expect(first.split(newAgentNote)).toHaveLength(2)
  expect(first.split(watchNote)).toHaveLength(2)
  expect(first).toContain("You're working in a git worktree")
  expect(first).toContain(".knowledge/INDEX.md")
  expect(first).not.toContain("asked before")
  await ask("and on")
  expect(texts()[1]).toBe("and on")
})

test("resuming a stopped turn uses the selected model and keeps the draft", async () => {
  sendPrompt(chat, undefined, prompt("build it"))
  await settle()
  stop(chat)
  await report(
    { type: "text", id: "a", delta: "Half done" },
    end("interrupted")
  )
  const model: ChatModel = {
    ...codex,
    cliId: "g",
    efforts: [{ id: "high", label: "High", modelId: null }],
  }
  changeDraft(chat, { text: "A separate follow-up", model, effort: "high" })

  resumeWork(chat, { model, effort: "high", access: "edits" })
  await settle()

  const resumed = calls.findLast(({ command }) => command === "send_turn")
  expect(resumed?.args.settings).toEqual({
    model: "g",
    effort: "high",
    access: "edits",
  })
  expect(resumed?.args.text).toContain("User: build it")
  expect(resumed?.args.text).toContain("Half done")
  expect(resumed?.args.text).toEndWith("Resume work from where you left off.")
  expect(resumed?.args.attachments).toEqual([])
  expect(getChat()?.turns.map(({ status }) => status)).toEqual([
    "interrupted",
    "running",
  ])
  expect(useChatStore.getState().drafts[chat]?.text).toBe(
    "A separate follow-up"
  )
})

test("resuming keeps the current session and restores a prompt stopped before delivery", async () => {
  const choice = prompt("Earlier message")
  sendPrompt(chat, undefined, choice)
  await settle()
  await report(end("completed"))
  sendPrompt(chat, undefined, prompt("Finish the feature"))
  stop(chat)

  resumeWork(chat, choice)
  resumeWork(chat, choice)
  await settle()

  expect(sent()).toHaveLength(2)
  expect(sent().at(-1)).toContain("User: Finish the feature")
  expect(sent().at(-1)).not.toContain("Earlier message")
  expect(
    calls.filter(({ command }) => command === "open_session")
  ).toHaveLength(1)
  expect(getChat()?.queue).toEqual([])
})

test("a stopped send that fails late preserves the resumed session", async () => {
  const first = Promise.withResolvers<void>()
  sending = first.promise
  sendPrompt(chat, undefined, prompt("build it"))
  await settle()
  stop(chat)
  await report(end("interrupted"))

  sending = undefined
  resumeWork(chat, prompt("continue", codex))
  await settle()
  await report({ type: "ready", nativeId: "resumed" })
  first.reject(new Error("The stopped send failed"))
  await settle()

  expect(getChat()?.thread?.id).toBe("resumed")
})

test("steering to another agent stops the first and hands over its work", async () => {
  sendPrompt(chat, undefined, prompt("build it"))
  await settle()
  await report(
    { type: "turnStarted" },
    { type: "text", id: "a", delta: "Half done" }
  )
  sendPrompt(chat, undefined, prompt("later"))
  sendPrompt(chat, undefined, prompt("take over", codex))
  expect(sent()).toEqual(["build it"])

  steer(chat, "take over")
  expect(calls.at(-1)?.command).toBe("interrupt_turn")
  await report(end("interrupted"))

  const text = sent()[1] ?? ""
  expect(text).toContain("User: build it")
  expect(text).toContain("Half done")
  expect(text).toContain("stopped this before it was finished")
  expect(text).toEndWith("take over")
  expect(getChat()?.queue[0]?.id).toBe("later")
})

test("a change of the MCP servers starts the agent again in its conversation", async () => {
  sendPrompt(chat, undefined, prompt("one"))
  await settle()
  await report({ type: "ready", nativeId: "native" }, end("completed"))
  noteMcpChange()
  sendPrompt(chat, undefined, prompt("two"))
  await settle()
  const opened = calls.filter(({ command }) => command === "open_session")
  expect(opened.map(({ args }) => [args.resume, args.servers])).toEqual([
    [null, true],
    ["native", true],
  ])
  expect(sent()).toEqual(["one", "two"])
})

test("steering the same agent keeps its session", async () => {
  sendPrompt(chat, undefined, prompt("one"))
  await settle()
  await report({ type: "turnStarted" })
  const opened = calls.length
  sendPrompt(chat, undefined, prompt("two"))
  steer(chat, "two")
  await report(end("interrupted"))
  expect(sent().at(-1)).toContain("User: one")
  expect(sent().at(-1)).toEndWith("two")
  expect(
    calls.slice(opened).some(({ command }) => command === "open_session")
  ).toBe(false)
})

test("messages steer the agent, in order and without losing any", async () => {
  const stops = () =>
    calls.filter(({ command }) => command === "interrupt_turn").length
  usePreferences.setState({ followUps: "steer" })
  sendPrompt(chat, undefined, prompt("one"))
  await settle()
  // The agent hasn't started on the first, so stopping it would lose it.
  sendPrompt(chat, undefined, prompt("two"))
  expect(stops()).toBe(0)
  await report({ type: "turnStarted" })
  expect(stops()).toBe(1)

  sendPrompt(chat, undefined, prompt("three"))
  expect(stops()).toBe(1)
  await report(end("interrupted"))
  expect(sent()).toHaveLength(2)
  expect(sent().at(-1)).toContain("User: one")
  expect(sent().at(-1)).toEndWith("two")
  expect(stops()).toBe(1)
  await report({ type: "turnStarted" })
  expect(stops()).toBe(2)
  await report(end("interrupted"))
  expect(sent()).toHaveLength(3)
  expect(sent().at(-1)).toContain("User: one")
  expect(sent().at(-1)).toContain("User: two")
  expect(sent().at(-1)).toEndWith("three")
  expect(getChat()?.queue).toEqual([])

  await report(end("completed"))
  sendPrompt(chat, undefined, prompt("four"))
  await settle()
  expect(sent().at(-1)).toBe("four")
})

test("a message held back by a failure doesn't stop the next one", async () => {
  usePreferences.setState({ followUps: "steer" })
  sendPrompt(chat, undefined, prompt("one"))
  await settle()
  sendPrompt(chat, undefined, prompt("held"))
  await report({ type: "turnEnded", outcome: "failed", message: "No" })
  sendPrompt(chat, undefined, prompt("next"))
  await settle()
  await report({ type: "turnStarted" })
  expect(calls.some(({ command }) => command === "interrupt_turn")).toBe(false)
  await report(end("completed"))
  expect(sent()).toEqual(["one", "next", "held"])
})

test("the other send queues a message while steering is the default", async () => {
  usePreferences.setState({ followUps: "steer" })
  sendPrompt(chat, undefined, prompt("one"))
  await settle()
  await report({ type: "turnStarted" })
  sendPrompt(chat, undefined, prompt("later"), "queue")
  expect(calls.some(({ command }) => command === "interrupt_turn")).toBe(false)
  expect(getChat()?.queue.map(({ id }) => id)).toEqual(["later"])
  await report(end("completed"))
  expect(sent()).toEqual(["one", "later"])
})

test("the other send steers while queueing is the default", async () => {
  sendPrompt(chat, undefined, prompt("one"))
  await settle()
  await report({ type: "turnStarted" })
  sendPrompt(chat, undefined, prompt("now"), "steer")
  expect(calls.at(-1)?.command).toBe("interrupt_turn")
  await report(end("interrupted"))
  expect(sent().at(-1)).toEndWith("now")
})

test("a follow-up being edited waits, then goes with its new text", async () => {
  sendPrompt(chat, undefined, prompt("one"))
  await settle()
  await report({ type: "turnStarted" })
  sendPrompt(chat, undefined, prompt("draft"))
  editQueued("draft")
  await report(end("completed"))
  expect(sent()).toEqual(["one"])
  expect(getChat()?.queue.map(({ id }) => id)).toEqual(["draft"])

  finishQueued(chat, "draft", "edited")
  await settle()
  expect(sent()).toEqual(["one", "edited"])
  expect(getChat()?.queue).toEqual([])
})

test("a canceled edit sends the follow-up as it was", async () => {
  sendPrompt(chat, undefined, prompt("one"))
  await settle()
  await report({ type: "turnStarted" })
  sendPrompt(chat, undefined, prompt("draft"))
  editQueued("draft")
  await report(end("completed"))
  finishQueued(chat, "draft")
  await settle()
  expect(sent()).toEqual(["one", "draft"])
})

test("a steering follow-up waits for its edit before stopping the agent", async () => {
  const stops = () =>
    calls.filter(({ command }) => command === "interrupt_turn").length
  usePreferences.setState({ followUps: "steer" })
  sendPrompt(chat, undefined, prompt("one"))
  await settle()
  sendPrompt(chat, undefined, prompt("two"))
  editQueued("two")
  await report({ type: "turnStarted" })
  expect(stops()).toBe(0)
  finishQueued(chat, "two", "two, changed")
  expect(stops()).toBe(1)
  await report(end("interrupted"))
  expect(sent().at(-1)).toEndWith("two, changed")
})

test("restoring drops what came after and starts over from what is left", async () => {
  sendPrompt(chat, undefined, prompt("first"))
  await settle()
  await report(end("completed"))
  sendPrompt(chat, undefined, prompt("second", codex))
  await settle()
  restore(chat, "second")
  expect(getChat()?.turns).toHaveLength(2)

  await report(end("completed"))
  restore(chat, "second")
  expect(getChat()?.turns.map(({ id }) => id)).toEqual(["first"])

  sendPrompt(chat, undefined, prompt("third", codex))
  await settle()
  expect(sent().at(-1)).toContain("User: first")
  expect(sent().at(-1)).not.toContain("second")
})

test("undoing puts the files back and tells the agent once", async () => {
  sendPrompt(chat, "/w", prompt("edit it"))
  await settle()
  const diff = {
    path: "/w/a",
    change: "edited" as const,
    lines: ["-a", "+b"],
    starts: [],
    added: 1,
    removed: 1,
    isBinary: false,
  }
  const tool = {
    id: "t",
    kind: "edit" as const,
    subject: "/w/a",
    status: "done" as const,
    output: null,
    diffs: [diff],
    parentId: null,
  }
  await report({ type: "tool", tool })
  await undoTurn(chat, "edit it")
  expect(getChat()?.turns[0]?.isUndone).toBeUndefined()

  await report(end("completed"))
  await undoTurn(chat, "edit it")
  expect(calls.at(-1)).toEqual({
    command: "undo_changes",
    args: { chatId: chat, folder: "/w", otherFolders: [], diffs: [diff] },
  })
  expect(getChat()?.turns[0]?.isUndone).toBe(true)

  sendPrompt(chat, "/w", prompt("next"))
  await settle()
  expect(sent().at(-1)).toStartWith("[I undid file changes")
  await report(end("completed"))
  sendPrompt(chat, "/w", prompt("last"))
  await settle()
  expect(sent().at(-1)).toBe("last")
})

test("an agent can work in all of its project's folders", async () => {
  const setFolders = (...folders: string[]) =>
    useProjectStore.setState({
      projects: [
        {
          id: "p",
          name: "p",
          icon: { kind: "symbol", name: "box", color: "gray" },
          folders,
          createdAt: 0,
        },
      ],
    })
  const opened = () =>
    calls
      .filter(({ command }) => command === "open_session")
      .map(({ args }) => [args.otherFolders, args.resume])
  setFolders("/api", "/w")
  sendPrompt(chat, "/w", prompt("one"))
  await settle()
  expect(opened().at(-1)).toEqual([["/api"], null])
  expect(sent().at(-1)).toMatch(
    /^\[This project has more folders.*: \/api\]\n\n\[[^\n]*\.knowledge\/INDEX\.md[^\n]*\]\n\none$/
  )
  await report({ type: "ready", nativeId: "n" }, end("completed"))

  // It's told once.
  const { length } = opened()
  sendPrompt(chat, "/w", prompt("two"))
  await settle()
  expect(sent().at(-1)).toBe("two")
  expect(opened()).toHaveLength(length)
  await report(end("completed"))

  // Another folder needs a new process, which goes on with the conversation.
  setFolders("/api", "/w", "/docs")
  sendPrompt(chat, "/w", prompt("three"))
  await settle()
  expect(opened().at(-1)).toEqual([["/api", "/docs"], "n"])
  expect(sent().at(-1)).toMatch(/: \/api, \/docs\]\n\nthree$/)
  await report(end("completed"))
  useProjectStore.setState({ projects: [] })
})

test("Codex suggestions are requested for messages sent by the person only", async () => {
  sendPrompt(chat, undefined, prompt("build it", codex))
  await settle()
  await report(end("completed"))
  sendPrompt(chat, undefined, {
    ...prompt("[Watch update: All checks passed]", codex),
    watch: {
      id: "checks",
      kind: "checks",
      subject: "main",
      title: "All checks passed",
    },
  })
  await settle()
  await report(end("completed"))

  const requests = calls.filter(({ command }) => command === "send_turn")
  expect(requests.map(({ args }) => args.suggest)).toEqual([true, false])
})

test("a new agent is told once how to show a video", async () => {
  sendPrompt(chat, undefined, prompt("one"))
  await settle()
  await report(end("completed"))
  sendPrompt(chat, undefined, prompt("two"))
  await settle()
  await report(end("completed"))
  const texts = calls
    .filter(({ command }) => command === "send_turn")
    .map(({ args }) => String(args.text))
  expect(texts.filter((text) => text.includes(videoNote))).toHaveLength(1)
  expect(texts.at(-1)).toBe("two")
})

test("an agent is pointed to its project's description once", async () => {
  const file = { path: "/w/PROJECT.md", modifiedAt: 1, candidates: [] }
  described = { ...file, text: "# App" }
  sendPrompt(chat, "/w", prompt("one"))
  await settle()
  expect(sent().at(-1)).toMatch(
    /^\[This project is described in \/w\/PROJECT\.md\..*\]\n\n\[[^\n]*\.knowledge\/INDEX\.md[^\n]*\]\n\none$/
  )
  await report(end("completed"))
  sendPrompt(chat, "/w", prompt("two"))
  await settle()
  expect(sent().at(-1)).toBe("two")
  await report(end("completed"))
  described = undefined
})

test("an agent receives each context map path once per session", async () => {
  contextMap = "/maps/project/CONTEXT.md"
  sendPrompt(chat, "/w", prompt("one"))
  await settle()
  await report(end("completed"))
  expect(sent().at(-1)).toContain(contextMap)

  sendPrompt(chat, "/w", prompt("two"))
  await settle()
  await report(end("completed"))
  expect(sent().at(-1)).toBe("two")

  contextMap = "/maps/updated/CONTEXT.md"
  sendPrompt(chat, "/w", prompt("three"))
  await settle()
  await report(end("completed"))
  expect(sent().at(-1)).toContain(contextMap)
})

test("a reply is unread, and its chat keeps the branch it worked on", async () => {
  sendPrompt(chat, "/w", prompt("one"))
  await settle()
  current = "feat/a"
  await report(end("completed"))
  await settle()
  expect(getChat()).toMatchObject({ isUnread: true, branch: "feat/a" })

  // Going back to main doesn't lose it, and stopping isn't news.
  markChatRead(chat)
  sendPrompt(chat, "/w", prompt("two"))
  await settle()
  current = "main"
  await report(end("interrupted"))
  await settle()
  expect(getChat()).toMatchObject({ isUnread: false, branch: "feat/a" })
})

test("a chat goes over several branches and keeps their pull requests", async () => {
  sendPrompt(chat, "/w", prompt("one"))
  await settle()
  current = "feat/a"
  await report(end("completed"))
  await settle()
  const url = "https://github.com/me/w/pull/7"
  found = [
    {
      wanted: "feat/a",
      number: 7,
      title: "A",
      url,
      state: "open",
      headRef: "feat/a",
      headSha: "a1",
      isMine: true,
    },
  ]

  // The person checks out another one between messages.
  current = "feat/b"
  sendPrompt(chat, "/w", prompt("two"))
  await settle()
  await Bun.sleep(40)
  expect(sent().at(-1)).toContain('now on the branch "feat/b"')
  expect(getChat()).toMatchObject({
    branch: "feat/b",
    pullRequests: [{ url }],
  })

  await report(end("completed"))
  await settle()
  sendPrompt(chat, "/w", prompt("three"))
  await settle()
  expect(sent().at(-1)).not.toContain("now on the branch")
  found = []
  current = "main"
})

test("a branch made for a chat shows at once, and its agent is told", async () => {
  sendPrompt(chat, "/w", prompt("one"))
  await settle()
  await report(end("completed"))
  await settle()
  current = "feat/new"
  showNewBranch(chat, current)
  expect(getChat()?.branch).toBe("feat/new")
  sendPrompt(chat, "/w", prompt("two"))
  await settle()
  expect(sent().at(-1)).toContain('now on the branch "feat/new"')
  current = "main"
})

test("a branch left before the first message isn't part of the chat", async () => {
  current = "feat/b"
  found = [{ wanted: "feat/a", number: 7, title: "A", url: "u", state: "open" }]
  sendPrompt(chat, "/w", prompt("one"), "queue", {
    kind: "worktree",
    path: "/t",
    branch: "feat/a",
  })
  await settle()
  await Bun.sleep(40)
  expect(getChat()?.branch).toBe("feat/b")
  expect(getChat()?.pullRequests ?? []).toEqual([])
  found = []
  current = "main"
})

const called = (name: string) =>
  calls.filter(({ command }) => command === name).map(({ args }) => args)

test("a new worktree is made before its agent starts there", async () => {
  const text = "Build it"
  const project = {
    id: "p",
    name: "W",
    icon: { kind: "symbol" as const, name: "box", color: "gray" as const },
    folders: ["/w", "/lib"],
    scripts: [
      { id: "s", name: "Set up", command: "bun i", runsInWorktrees: true },
      { id: "t", name: "Test", command: "bun test" },
    ],
    createdAt: 0,
  }
  useProjectStore.setState({ projects: [project] })
  sendPrompt(chat, "/w", { ...prompt("one"), text }, "queue", {
    kind: "new",
    base: "dev",
  })
  expect(getChat()).toMatchObject({
    folder: "/w",
    newWorktree: { base: "dev" },
    preparing: "Creating worktree",
  })
  await settle()
  await settle()

  expect(called("create_worktree")).toMatchObject([
    { worktree: { folder: "/w", branch: "rcode/build-it", base: "dev" } },
  ])
  expect(called("run_workspace_script")).toMatchObject([
    { scriptId: "s", projectFolder: "/w", folder: made.folder },
  ])
  expect(called("open_session")).toMatchObject([
    { folder: made.folder, otherFolders: ["/lib"] },
  ])
  expect(sent().at(-1)).toContain("git worktree")
  expect(sent().at(-1)).toContain("`bun i` failed")
  const { folder, worktree, branch, newWorktree, preparing } = getChat() ?? {}
  expect({ folder, worktree, branch, newWorktree, preparing }).toEqual({
    folder: "/w",
    worktree: made.folder,
    branch: made.branch,
    newWorktree: undefined,
    preparing: undefined,
  })
  useProjectStore.setState({ projects: [] })
})

test("a new chat works on the branch that is there", async () => {
  sendPrompt(chat, "/w", prompt("one"), "queue", { kind: "checkout" })
  await settle()
  sendPrompt("beside", "/w", prompt("two"), "queue", {
    kind: "worktree",
    path: "/trees/w/a",
    branch: "a",
  })
  await settle()
  expect(called("switch_branch")).toEqual([])
  expect(called("create_worktree")).toEqual([])
  expect(sent()).toHaveLength(2)
})

test("a worktree that comes back is set up again", async () => {
  const project = {
    id: "p",
    name: "W",
    icon: { kind: "symbol" as const, name: "box", color: "gray" as const },
    folders: ["/w"],
    scripts: [
      { id: "s", name: "Set up", command: "bun i", runsInWorktrees: true },
    ],
    createdAt: 0,
  }
  useProjectStore.setState({ projects: [project] })
  isRestored = true
  sendPrompt(chat, "/w", prompt("one"), "queue", {
    kind: "worktree",
    path: "/trees/w/a",
    branch: "a",
  })
  await settle()
  await settle()
  const commands = calls.map(({ command }) => command)
  expect(called("run_workspace_script")).toMatchObject([
    { scriptId: "s", projectFolder: "/w", folder: "/trees/w/a" },
  ])
  expect(commands.indexOf("run_workspace_script")).toBeLessThan(
    commands.indexOf("open_session")
  )
  expect(sent()[0]).toContain("`bun i` failed")
  expect(getChat()?.preparing).toBeUndefined()
  useProjectStore.setState({ projects: [] })
})

test("stopping while the worktree is made doesn't make a second one", async () => {
  let finish: (worktree: unknown) => void = () => undefined
  making = new Promise((resolve) => {
    finish = resolve
  })
  sendPrompt(chat, "/w", prompt("one"), "queue", { kind: "new" })
  await settle()
  stop(chat)
  expect(getChat()?.turns.at(-1)?.status).toBe("interrupted")
  sendPrompt(chat, "/w", prompt("two"))
  await settle()
  expect(called("open_session")).toEqual([])

  finish(made)
  await settle()
  await settle()
  expect(called("create_worktree")).toHaveLength(1)
  expect(called("open_session")).toHaveLength(1)
  expect(sent()).toHaveLength(1)
  expect(sent()[0]).toContain("two")
})

test("a worktree that can't be made fails the message, and can be retried", async () => {
  making = Promise.reject("No space left.")
  sendPrompt(chat, "/w", prompt("one"), "queue", { kind: "new" })
  await settle()
  expect(getChat()?.turns.at(-1)).toMatchObject({
    status: "failed",
    error: "No space left.",
  })
  expect(getChat()?.newWorktree).toBeDefined()
  expect(called("open_session")).toEqual([])
})

test("a folder without git works in the folder itself", async () => {
  isRepository = false
  sendPrompt(chat, "/w", prompt("one"), "queue", { kind: "new" })
  await settle()
  await settle()
  expect(called("create_worktree")).toEqual([])
  expect(called("open_session")).toMatchObject([{ folder: "/w" }])
  expect(getChat()?.worktree).toBeUndefined()
})

test("a chat in a worktree brings it back before its agent opens", async () => {
  sendPrompt(chat, "/w", prompt("one"), "queue", {
    kind: "worktree",
    path: "/trees/w/a",
    branch: "a",
  })
  await settle()
  const commands = calls.map(({ command }) => command)
  expect(called("restore_worktree")).toEqual([
    { folder: "/w", worktree: "/trees/w/a", branch: "a" },
  ])
  expect(commands.indexOf("restore_worktree")).toBeLessThan(
    commands.indexOf("open_session")
  )
  expect(called("open_session")).toMatchObject([{ folder: "/trees/w/a" }])
})

test("a chat that settles on its own stays unread, in its place", async () => {
  sendPrompt(chat, undefined, prompt("one"))
  await settle()
  await report(end("completed"))
  const before = getChat()
  expect(before?.isUnread).toBe(true)
  putAwayChats([chat])
  expect(getChat()?.isUnread).toBe(true)
  expect(getChat()?.settledAt).toEqual(before?.updatedAt)
})

test("writing in a settled chat brings it back", async () => {
  sendPrompt(chat, undefined, prompt("one"))
  await settle()
  await report(end("completed"))
  settleChats([chat])
  expect(getChat()?.settledAt).toBeInstanceOf(Date)
  sendPrompt(chat, undefined, prompt("two"))
  expect(getChat()?.settledAt).toBeUndefined()
})

test("stopping for good ends its commands and leaves what waits unsent", async () => {
  sendPrompt(chat, undefined, prompt("first"))
  await settle()
  sendPrompt(chat, undefined, prompt("later"), "queue")
  endSession(chat, true)
  await settle()
  expect(calls.at(-1)).toMatchObject({
    command: "close_session",
    args: { chatId: chat, endsCommands: true },
  })
  expect(sent()).toEqual(["first"])
  expect(getChat()?.turns.at(-1)?.status).toBe("interrupted")
  expect(getChat()?.queue.map(({ id }) => id)).toEqual(["later"])
})

test("a background subagent and its question go with their agent", async () => {
  const goOn = async () => {
    sendPrompt(chat, undefined, prompt("first"))
    await settle()
    await report(
      {
        type: "tool",
        tool: {
          id: "s",
          kind: "agent",
          subject: "Look around",
          status: "running",
          output: null,
          parentId: null,
          diffs: [],
        },
      },
      end("completed"),
      { type: "question", id: "q", questions: [] }
    )
    expect(getChat()?.requests).toHaveLength(1)
    expect(getChat()?.turns.at(-1)?.parts).toHaveLength(1)
    expect(countWork(useChatStore.getState().chats).waiting).toBe(1)
  }
  const nothing = { working: 0, waiting: 0 }

  await goOn()
  await report({ type: "closed" })
  expect(countWork(useChatStore.getState().chats)).toEqual(nothing)

  chat = crypto.randomUUID()
  useChatStore.setState({ chats: {} })
  await goOn()
  endSession(chat, true)
  expect(countWork(useChatStore.getState().chats)).toEqual(nothing)
})

const HOUR_MS = 60 * 60_000

/** Ends the reply at a plan limit that resets in an hour. */
async function hitLimit(...before: SessionEvent[]): Promise<number> {
  const resetsAt = Date.now() + HOUR_MS
  await report(
    ...before,
    { type: "limitReached", resetsAt, windowMinutes: 300 },
    { type: "turnEnded", outcome: "failed", message: "Limit" }
  )
  return resetsAt
}

test("a chat goes on by itself once its limit resets, only once", async () => {
  sendPrompt(chat, undefined, prompt("build it"))
  await settle()
  const resetsAt = await hitLimit({ type: "text", id: "a", delta: "Half" })
  changeLimit(chat, { resumes: true })

  await checkLimits(resetsAt)
  expect(sent()).toHaveLength(1)

  await checkLimits(resetsAt + HOUR_MS)
  await checkLimits(resetsAt + HOUR_MS)
  await settle()
  expect(sent()).toEqual(["build it", "Resume work from where you left off."])
  expect(getChat()?.limit).toBeUndefined()
})

test("a message the limit refused is sent again as it was", async () => {
  sendPrompt(chat, undefined, prompt("build it"))
  await settle()
  await hitLimit()
  resumeLimited(chat, { model: codex, access: "edits" })
  await settle()

  expect(getChat()?.turns).toHaveLength(1)
  expect(getChat()?.turns[0]?.prompt).toMatchObject({
    text: "build it",
    model: { agent: "openai" },
    access: "edits",
  })
})

test("going on after a limit or a stop still plans when that was asked", async () => {
  sendPrompt(chat, undefined, { ...prompt("build it"), mode: "plan" })
  await settle()
  await hitLimit({ type: "text", id: "a", delta: "Reading" })
  resumeLimited(chat)
  await settle()
  const mode = () => {
    const call = calls.findLast(({ command }) => command === "send_turn")
    return (call?.args.settings as { mode?: string } | undefined)?.mode
  }
  expect(mode()).toBe("plan")

  stop(chat)
  await report(end("interrupted"))
  resumeWork(chat, prompt("continue"))
  await settle()
  expect(sent()).toHaveLength(3)
  expect(mode()).toBe("plan")
})

test("a plan written as text is still what the agent answered", async () => {
  sendPrompt(chat, undefined, { ...prompt("build it"), mode: "plan" })
  await settle()
  await report(
    { type: "text", id: "a", delta: "# The plan\n\n1. Do it" },
    end("completed")
  )
  const turn = getChat()?.turns.at(-1)
  expect(turn?.parts.at(-1)?.type).toBe("planDocument")
  expect(finalAnswer(turn)).toBe("# The plan\n\n1. Do it")
})

test("a snoozed chat comes back unread, and waits for the person", async () => {
  sendPrompt(chat, undefined, prompt("build it"))
  await settle()
  const resetsAt = await hitLimit()
  snoozeChat(chat)
  expect(getChat()?.settledAt).toBeDefined()
  expect(getChat()?.isUnread).toBe(false)

  await checkLimits(resetsAt + HOUR_MS)
  expect(getChat()?.settledAt).toBeUndefined()
  expect(getChat()).toMatchObject({ isUnread: true, limit: { isOver: true } })
  expect(sent()).toHaveLength(1)
})

test("a chat snoozed while its agent works comes back when it's done", async () => {
  const stopWakes = startSnoozeWakes()
  sendPrompt(chat, undefined, prompt("build it"))
  await settle()
  snoozeChats([chat], new Date(Date.now() + HOUR_MS))
  markChatRead(chat)
  await report({ type: "text", id: "a", delta: "Working" })
  // Snoozing never stops the agent.
  expect(getChat()?.snoozedUntil).toBeDefined()
  expect(calls.some(({ command }) => command === "interrupt_turn")).toBe(false)

  await report(end("completed"))
  expect(getChat()?.snoozedUntil).toBeUndefined()
  expect(getChat()?.isUnread).toBe(true)
  stopWakes()
})

test("only the person's own message wakes a snoozed chat as it's sent", async () => {
  sendPrompt(chat, undefined, prompt("build it"))
  await settle()
  await report(end("completed"))
  const until = new Date(Date.now() + HOUR_MS)
  snoozeChats([chat], until)
  const watch = { id: "w" } as unknown as Prompt["watch"]
  sendPrompt(chat, undefined, { ...prompt("checks passed"), watch })
  await settle()
  expect(getChat()?.snoozedUntil).toEqual(until)

  await report(end("completed"))
  sendPrompt(chat, undefined, prompt("go on"))
  await settle()
  expect(getChat()?.snoozedUntil).toBeUndefined()
})

test("settling a snoozed chat by hand ends its snooze", async () => {
  sendPrompt(chat, undefined, prompt("build it"))
  await settle()
  await report(end("completed"))
  snoozeChats([chat], new Date(Date.now() + HOUR_MS))
  settleChats([chat])
  expect(getChat()?.snoozedUntil).toBeUndefined()
  expect(getChat()?.settledAt).toBeDefined()
})

test("what a watch sends waits for the limit, and keeps the plan to resume", async () => {
  sendPrompt(chat, undefined, prompt("build it"))
  await settle()
  await hitLimit()
  changeLimit(chat, { resumes: true })
  const watch = { id: "w" } as unknown as Prompt["watch"]
  sendPrompt(chat, undefined, { ...prompt("checks passed"), watch })

  expect(getChat()?.queue.map(({ id }) => id)).toEqual(["checks passed"])
  expect(getChat()?.limit?.resumes).toBe(true)
  expect(sent()).toHaveLength(1)
})

const file = {
  id: "file",
  name: "a.txt",
  size: 1,
  type: "text/plain",
  kind: "text" as const,
  saved: "a.txt",
}

test("an edited message takes the place of itself and what came after", async () => {
  const kept = { ...file, chatId: chat }
  const dropped = { ...kept, id: "later", saved: "later.txt" }
  sendPrompt(chat, "/w", { ...prompt("one"), attachments: [kept] })
  await settle()
  await report({ type: "turnStarted" }, end("completed"))
  sendPrompt(chat, "/w", { ...prompt("two"), attachments: [dropped] })
  await settle()

  // Not while the agent works.
  resendEdited(chat, "one", "uno", { model: claude, access: "ask" })
  expect(getChat()?.turns).toHaveLength(2)
  await report({ type: "turnStarted" }, end("completed"))

  resendEdited(chat, "one", "uno", { model: codex, access: "edits" })
  await settle()
  expect(getChat()?.turns).toHaveLength(1)
  expect(getChat()?.turns[0]?.prompt).toMatchObject({
    text: "uno",
    attachments: [kept],
    model: codex,
    access: "edits",
  })
  expect(called("delete_attachment")).toMatchObject([{ name: "later.txt" }])
  // A new session, which never read what was dropped.
  expect(called("open_session").at(-1)?.resume ?? null).toBeNull()
  expect(sent().at(-1)).toContain("uno")
  expect(sent().at(-1)).not.toContain("earlier_conversation")
})

test("editing a message ends what the dropped turns were watching", async () => {
  const watchFor = (id: string): Watch => ({
    id: `watch-${id}`,
    turnId: id,
    source: "",
    status: "watching",
    createdAt: 0,
    until: 0,
    errors: 0,
    events: [],
  })
  for (const id of ["one", "two"]) {
    sendPrompt(chat, "/w", prompt(id))
    await settle()
    await report({ type: "turnStarted" }, end("completed"))
  }
  const found = (id: string): Prompt => ({
    ...prompt(`found-${id}`),
    watch: { id: `watch-${id}`, kind: "timer", subject: "", title: "", at: 0 },
  })
  useChatStore.setState(({ chats }) => ({
    chats: {
      ...chats,
      [chat]: {
        ...(chats[chat] as Conversation),
        watches: [watchFor("one"), watchFor("two")],
        queue: [found("one"), found("two")],
      },
    },
  }))

  resendEdited(chat, "two", "dos", { model: claude, access: "ask" })
  expect(getChat()?.watches?.map(({ id }) => id)).toEqual(["watch-one"])
  expect(getChat()?.queue.map(({ id }) => id)).toEqual(["found-one"])
})

test("branching off copies a chat up to a reply and leaves it alone", async () => {
  sendPrompt(chat, "/w", {
    ...prompt("one"),
    attachments: [{ ...file, chatId: chat }],
  })
  await settle()
  await report({ type: "turnStarted" }, end("completed"))
  sendPrompt(chat, "/w", prompt("two"))
  await settle()
  expect(await branchOff(chat, "two")).toBeUndefined()

  const before = getChat()
  const id = (await branchOff(chat, "one")) ?? ""
  expect(getChat()).toBe(before)
  const branched = useChatStore.getState().chats[id]
  expect(branched).toMatchObject({
    title: "Branch: one",
    folder: "/w",
    branchedFrom: { chatId: chat, title: "one" },
    turns: [{ status: "completed", record: { skip: true } }],
  })
  const turn = branched?.turns[0]
  expect(turn?.id).not.toBe("one")
  expect(branched?.branchedFrom?.turnId).toBe(turn?.id)
  expect(turn?.prompt?.attachments).toMatchObject([
    { chatId: id, saved: "copy.txt" },
  ])
  expect(branched?.thread).toBeUndefined()

  sendPrompt(id, "/w", prompt("three"))
  await settle()
  expect(sent().at(-1)).toContain("earlier_conversation")
  expect(sent().at(-1)).toContain("User: one")
  expect(sent().at(-1)).not.toContain("User: two")
  endSession(id)
})

test("one prompt goes to several models, each in a worktree of its own", async () => {
  const { sendToModels } = await import("@/lib/chat/send-to-models")
  const file = {
    id: "f",
    chatId: chat,
    name: "notes.txt",
    size: 1,
    type: "text/plain",
    kind: "file" as const,
    saved: "notes.txt",
  }
  const ids = sendToModels({
    chatId: chat,
    folder: "/w",
    workspace: { kind: "checkout" },
    prompt: { text: "Build it", attachments: [file], access: "edits" },
    models: [{ model: claude }, { model: codex, effort: "high" }],
    pullRequest: "https://github.com/acme/app/pull/7",
  })
  await settle()
  await settle()

  expect(ids[0]).toBe(chat)
  const chats = ids.map((id) => useChatStore.getState().chats[id])
  const group = chats[0]?.comparison
  expect(group?.chats.map(({ chatId }) => chatId)).toEqual(ids)
  expect(chats[1]?.comparison).toEqual(group)
  expect(chats.map((one) => one?.title)).toEqual([
    `${claude.name}: Build it`,
    `${codex.name}: Build it`,
  ])
  // The second starts after its files are copied, and is linked all the same.
  expect(chats.map((one) => one?.pullRequests?.length)).toEqual([1, 1])
  expect(chats.map((one) => one?.turns[0]?.prompt?.model.agent)).toEqual([
    "claude",
    "openai",
  ])
  expect(chats[1]?.turns[0]?.prompt).toMatchObject({
    text: "Build it",
    effort: "high",
    access: "edits",
    attachments: [{ chatId: ids[1], name: "notes.txt", saved: "copy.txt" }],
  })
  // Whatever was chosen, neither works in the checkout the other uses.
  expect(called("create_worktree")).toHaveLength(2)
})

test("a model that can't start fails alone", async () => {
  const { sendToModels } = await import("@/lib/chat/send-to-models")
  worktreeFailures.push("No space left.")
  const ids = sendToModels({
    chatId: chat,
    folder: "/w",
    workspace: undefined,
    prompt: { text: "Build it", attachments: [], access: "ask" },
    models: [{ model: claude }, { model: codex }],
  })
  await settle()
  await settle()
  const [failed, started] = ids.map((id) => useChatStore.getState().chats[id])
  expect(failed?.turns.at(-1)).toMatchObject({
    status: "failed",
    error: "No space left.",
  })
  expect(started?.worktree).toBe(made.folder)
  expect(called("open_session")).toMatchObject([{ folder: made.folder }])
})
