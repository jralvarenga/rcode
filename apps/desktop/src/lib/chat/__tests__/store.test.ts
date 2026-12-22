import { afterAll, beforeEach, expect, test } from "bun:test"

import type { SessionEvent } from "@/models/agents/session"
import type { ChatModel, Prompt } from "@/models/chat"

type Call = { command: string; args: Record<string, unknown> }

/** Stands in for the Rust side, the only part that isn't ours to run here. */
const calls: Call[] = []
/** The file that describes the project, when there is one. */
let described: unknown
let sending: Promise<void> | undefined
let current = "main"
const callbacks: ((message: unknown) => void)[] = []
const stubs = {
  isTauri: true,
  window: globalThis,
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: clearTimeout,
  __TAURI_INTERNALS__: {
    transformCallback: (callback: (message: unknown) => void) =>
      callbacks.push(callback) - 1,
    unregisterCallback: () => undefined,
    invoke: async (command: string, args: Record<string, unknown>) => {
      calls.push({ command, args })
      if (command === "send_turn") return sending
      if (command === "project_description") return described
      if (command === "workspace_branches")
        return { current, main: null, names: [] }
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
const { restore, resumeWork, sendPrompt, steer, stop, undoTurn, useChatStore } =
  await import("@/lib/chat/store")
const { changeDraft } = await import("@/lib/chat/drafts")
const { markChatRead } = await import("@/lib/chat/organize")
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
const sent = () =>
  calls
    .filter(({ command }) => command === "send_turn")
    .map(({ args }) => String(args.text))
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
  callbacks[channel.id]?.({ message: events, index })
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
  chat = crypto.randomUUID()
  useChatStore.setState({ chats: {} })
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
  await report({ type: "text", id: "a", delta: "Half done" })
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

test("steering the same agent keeps its session", async () => {
  sendPrompt(chat, undefined, prompt("one"))
  await settle()
  const opened = calls.length
  sendPrompt(chat, undefined, prompt("two"))
  steer(chat, "two")
  await report(end("interrupted"))
  expect(sent().at(-1)).toBe("two")
  expect(
    calls.slice(opened).some(({ command }) => command === "open_session")
  ).toBe(false)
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
    /^\[This project has more folders.*: \/api\]\n\none$/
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

test("an agent is pointed to its project's description once", async () => {
  const file = { path: "/w/PROJECT.md", modifiedAt: 1, candidates: [] }
  described = { ...file, text: "# App" }
  sendPrompt(chat, "/w", prompt("one"))
  await settle()
  expect(sent().at(-1)).toMatch(
    /^\[This project is described in \/w\/PROJECT\.md\..*\]\n\none$/
  )
  await report(end("completed"))
  sendPrompt(chat, "/w", prompt("two"))
  await settle()
  expect(sent().at(-1)).toBe("two")
  await report(end("completed"))
  described = undefined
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
