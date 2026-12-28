import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"

import type { SessionEvent } from "@/models/agents/session"
import type { ChatModel, Prompt } from "@/models/chat"

type Call = { command: string; args: Record<string, unknown> }
type Row = Record<string, unknown>

const HOME = "/Users/someone"
const FOLDER = "/code/app"

/** Stands in for the Rust side, the only part that isn't ours to run here. */
const calls: Call[] = []
const callbacks: ((message: unknown) => void)[] = []
const worktree = {
  path: "/trees/app/fix",
  folder: "/trees/app/fix",
  branch: "fix",
  head: "a1",
  isMain: false,
  isCurrent: false,
  isLocked: false,
  isMissing: false,
  committedAt: null,
  subject: null,
}
/** Everything the server sent, by connection. */
const frames = new Map<number, Row[]>()
let onRemoteEvent: ((payload: unknown) => void) | undefined

const EARLY = 1000
let early: ReturnType<typeof connect> | undefined
const HOST = {
  environment: {
    environmentId: "env",
    label: "This Mac",
    platform: { os: "darwin", arch: "arm64" },
    serverVersion: "0.1.18",
    capabilities: { repositoryIdentity: false },
  },
  auth: {
    policy: "remote-reachable",
    bootstrapMethods: ["one-time-token"],
    sessionMethods: ["bearer-access-token"],
    sessionCookieName: "t3_session",
  },
  home: HOME,
}

const answers: Record<string, (args: Record<string, unknown>) => unknown> = {
  "plugin:event|listen": ({ event, handler }) => {
    if (event === "remote-event") {
      onRemoteEvent = (payload) =>
        callbacks[handler as number]?.({ event, id: 1, payload })
    }
    return 1
  },
  load_history: () => ({ chats: [], drafts: [], projects: [] }),
  chat_heads: () => [],
  remote_ready: () => {
    // As a phone does that was waiting for rcode to open.
    early = connect(EARLY)
    return HOST
  },
  remote_send: ({ connection, frames: batch }) => {
    const id = connection as number
    const sent = (batch as string[]).map((text) => JSON.parse(text) as Row)
    frames.set(id, [...(frames.get(id) ?? []), ...sent])
    return null
  },
  remote_close: () => null,
  list_worktrees: () => [worktree],
  workspace_branches: () => ({ current: "main", main: "main", names: [] }),
}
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
      return answers[command]?.(args)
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

const { queryClient } = await import("@/lib/query-client")
const { agentModelsKey } = await import("@/hooks/agents/use-agent-models")
const { agentStatusOptions } = await import("@/hooks/agents/use-agent-status")
const { agentProviders } = await import("@/lib/agents/providers")
const { sendPrompt, useChatStore } = await import("@/lib/chat/store")
const { usePreferences } = await import("@/lib/chat/preferences")
const { useProjectStore } = await import("@/lib/projects/store")
const { startRemote } = await import("@/lib/remote/server")

const opus: ChatModel = {
  id: "claude:opus",
  agent: "claude",
  cliId: "opus",
  name: "Opus",
  isDefault: true,
  defaultEffort: "medium",
  efforts: [
    { id: "medium", label: "Medium", modelId: null },
    { id: "high", label: "High", modelId: null },
  ],
} as unknown as ChatModel
const selection = {
  instanceId: "claudeAgent",
  model: "opus",
  options: [{ id: "effort", value: "high" }],
}

function prompt(id: string, text = id): Prompt {
  return { id, text, attachments: [], model: opus, access: "ask" }
}

const settle = (time = 20) =>
  new Promise((resolve) => setTimeout(resolve, time))
/** Longer than changes are held back to go together. */
const TOLD = 180

/** An app that is connected, speaking as T3 Code's do. */
function connect(id: number, canOperate = true) {
  frames.delete(id)
  onRemoteEvent?.({ type: "opened", id, canOperate })
  let last = 0
  const say = (message: Row) =>
    onRemoteEvent?.({ type: "message", id, text: JSON.stringify(message) })
  const request = (tag: string, payload: Row = {}): string => {
    last += 1
    say({ _tag: "Request", id: String(last), tag, payload, headers: [] })
    return String(last)
  }
  const answersTo = (requestId: string) =>
    (frames.get(id) ?? []).filter((frame) => frame.requestId === requestId)
  return {
    /** Asks once, and returns how it ended. */
    ask: async (tag: string, payload: Row = {}): Promise<Row> => {
      const requestId = request(tag, payload)
      for (let tries = 0; tries < 50; tries += 1) {
        const exit = answersTo(requestId).find(({ _tag }) => _tag === "Exit")
        if (exit) return exit.exit as Row
        await settle(5)
      }
      throw new Error(`${tag} wasn't answered.`)
    },
    /** Follows a stream, and returns a way to read what came since. */
    follow: (tag: string, payload: Row = {}) => {
      const requestId = request(tag, payload)
      let seen = 0
      return async (): Promise<Row[]> => {
        await settle(TOLD)
        const news: Row[] = []
        // What waited for the last to be confirmed comes right after it.
        for (;;) {
          const chunks = answersTo(requestId).slice(seen)
          if (!chunks.length) return news
          seen += chunks.length
          news.push(...chunks.flatMap(({ values }) => (values as Row[]) ?? []))
          say({ _tag: "Ack", requestId })
          await settle(5)
        }
      }
    },
  }
}

let command = 0
const send = (app: ReturnType<typeof connect>, type: string, rest: Row) => {
  command += 1
  return app.ask("orchestration.dispatchCommand", {
    type,
    commandId: `command-${command}`,
    ...rest,
  })
}
const message = (messageId: string, rest: Row = {}) => ({
  threadId: chat,
  messageId,
  text: messageId,
  attachments: [],
  createdBy: "user",
  creationSource: "mobile",
  dispatchMode: { type: "start_immediately" },
  ...rest,
})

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

const permission: SessionEvent = {
  type: "permission",
  request: {
    id: "ask-1",
    toolId: null,
    kind: "command",
    subject: "rm -r dist",
    reason: null,
    diffs: [],
    canAlwaysAllow: false,
  },
}
const done: SessionEvent = {
  type: "turnEnded",
  outcome: "completed",
  message: null,
}

/** Its own for each test, since connections outlive the store. */
let chat = ""
let connection = 0
const nextApp = (canOperate = true) => {
  connection += 1
  return connect(connection, canOperate)
}
const getChat = () => useChatStore.getState().chats[chat]
const sentTurns = () => calls.filter(({ command }) => command === "send_turn")

beforeAll(async () => {
  for (const { id } of agentProviders) {
    queryClient.setQueryData(agentStatusOptions(id).queryKey, {
      installed: id === "claude",
      auth: "signedIn",
    } as never)
  }
  queryClient.setQueryData(agentModelsKey("claude"), [opus])
  useChatStore.setState({ isListed: true })
  await startRemote()
})

beforeEach(() => {
  calls.length = 0
  chat = crypto.randomUUID()
  useChatStore.setState({ chats: {}, saved: {} })
  useProjectStore.setState({
    projects: [
      {
        id: "project-1",
        name: "App",
        icon: { type: "symbol", name: "folder" },
        folders: [FOLDER],
        createdAt: 1,
      } as never,
    ],
  })
  usePreferences.setState({ followUps: "queue" })
})

test("answers an app that connected while rcode was opening", async () => {
  expect(await early?.ask("server.getConfig")).toMatchObject({
    _tag: "Success",
    value: { homeDirectory: HOME },
  })
})

test("lists projects and chats, and says when they change", async () => {
  sendPrompt(chat, FOLDER, prompt("m1", "Fix the tests"))
  const app = nextApp()
  const shell = app.follow("orchestration.subscribeShell")

  const [first, second] = await shell()
  expect(first).toMatchObject({
    kind: "snapshot",
    snapshot: {
      projects: [
        { id: "project-1", title: "App", workspaceRoot: FOLDER },
        { id: "rcode:chats", workspaceRoot: HOME },
      ],
      threads: [{ id: chat, projectId: "project-1", status: "running" }],
      archivedThreads: [],
    },
  })
  expect(second).toMatchObject({ kind: "synchronized" })

  await report(done)
  expect((await shell()).at(-1)).toMatchObject({
    kind: "thread.updated",
    location: "active",
    thread: { id: chat, status: "completed", activeRunId: null },
  })

  await send(app, "thread.archive", { threadId: chat })
  expect(await shell()).toMatchObject([
    { kind: "thread.updated", location: "archive" },
  ])
  await send(app, "thread.delete", { threadId: chat })
  expect(await shell()).toMatchObject([
    { kind: "thread.removed", threadId: chat },
  ])
})

test("sends a plan as the message it is", async () => {
  sendPrompt(chat, FOLDER, { ...prompt("m1"), mode: "plan" })
  await settle()
  await report({ type: "text", id: "a", delta: "# The plan" }, done)
  const thread = nextApp().follow("orchestration.subscribeThread", {
    threadId: chat,
  })
  expect((await thread())[0]).toMatchObject({
    projection: {
      messages: [{ role: "user" }, { role: "assistant", text: "# The plan" }],
    },
  })
})

test("exposes an interactive page as readable text to remote clients", async () => {
  sendPrompt(chat, FOLDER, prompt("m1"))
  await settle()
  const { appendHtml } = await import("@/lib/chat/events")
  useChatStore.setState(({ chats }) => {
    const current = chats[chat]
    const turn = current?.turns.at(-1)
    if (!current || !turn) throw new Error("Expected a live reply")
    const withPage = appendHtml(current, turn.id, {
      type: "html",
      id: "page",
      title: "Counter",
      text: "Count: 0",
      html: "<p>Count: 0</p><script>console.log('interactive')</script>",
      height: 50,
      startedAt: 1,
      endedAt: 1,
    })
    return { chats: { ...chats, [chat]: withPage } }
  })
  await report(done)
  const thread = nextApp().follow("orchestration.subscribeThread", {
    threadId: chat,
  })
  const [snapshot] = await thread()
  expect(snapshot).toMatchObject({
    projection: {
      messages: [{ role: "user" }, { role: "assistant", text: "Count: 0" }],
    },
  })
  expect(JSON.stringify(snapshot)).not.toContain("<script>")
})

test("follows a reply as only what was added to it", async () => {
  sendPrompt(chat, FOLDER, prompt("m1"))
  await settle()
  await report({ type: "text", id: "a", delta: "Hel" })
  const app = nextApp()
  const thread = app.follow("orchestration.subscribeThread", { threadId: chat })
  expect((await thread())[0]).toMatchObject({
    kind: "snapshot",
    projection: {
      id: chat,
      runs: [{ id: "run:m1", status: "running" }],
      messages: [
        { id: "m1", role: "user", text: "m1" },
        { role: "assistant", text: "Hel", streaming: true },
      ],
    },
  })

  await report({ type: "text", id: "a", delta: "lo" })
  expect(await thread()).toMatchObject([
    { kind: "text-delta", target: "message", offset: 3, chunk: "lo" },
  ])

  await report(done)
  const last = await thread()
  expect(last.every(({ kind }) => kind === "event")).toBe(true)
  expect(last).toContainEqual(
    expect.objectContaining({
      event: expect.objectContaining({
        type: "message.updated",
        payload: expect.objectContaining({ text: "Hello", streaming: false }),
      }),
    })
  )
})

test("sends a message once, however often the app sends it", async () => {
  const app = nextApp()
  sendPrompt(chat, FOLDER, prompt("m1"))
  await settle()
  await report(done)
  const again = {
    type: "message.dispatch",
    commandId: "same",
    ...message("m2", { modelSelection: selection }),
  }
  const [first, second] = await Promise.all([
    app.ask("orchestration.dispatchCommand", again),
    app.ask("orchestration.dispatchCommand", again),
  ])
  expect(first).toMatchObject({ _tag: "Success" })
  expect(second).toMatchObject({ _tag: "Success" })
  await send(app, "message.dispatch", message("m2"))
  await settle()

  expect(getChat()?.turns.map(({ id }) => id)).toHaveLength(2)
  expect(getChat()?.turns.at(-1)?.prompt).toMatchObject({
    id: "m2",
    model: { cliId: "opus" },
    effort: "high",
    access: "ask",
  })
  expect(sentTurns()).toHaveLength(2)
})

test("queues or steers with what was sent while the agent works", async () => {
  const app = nextApp()
  sendPrompt(chat, FOLDER, prompt("m1"))
  await settle()
  await report({ type: "turnStarted" })
  await send(app, "message.dispatch", message("m2"))
  expect(getChat()?.queue.map(({ id }) => id)).toEqual(["m2"])
  expect(calls.some(({ command }) => command === "interrupt_turn")).toBe(false)

  await send(app, "queued-run.edit", {
    threadId: chat,
    runId: "run:m2",
    text: "Better",
  })
  expect(getChat()?.queue).toMatchObject([{ id: "m2", text: "Better" }])
  await send(app, "queued-run.cancel", { threadId: chat, runId: "run:m2" })
  expect(getChat()?.queue).toEqual([])

  await send(
    app,
    "message.dispatch",
    message("m3", { deliveryIntent: "steer" })
  )
  await settle()
  expect(calls.some(({ command }) => command === "interrupt_turn")).toBe(true)
})

test("shows a permission and passes the answer on", async () => {
  const app = nextApp()
  sendPrompt(chat, FOLDER, prompt("m1"))
  await settle()
  const thread = app.follow("orchestration.subscribeThread", { threadId: chat })
  await thread()
  await report(permission)
  expect(await thread()).toContainEqual(
    expect.objectContaining({
      event: expect.objectContaining({
        type: "runtime-request.updated",
        payload: expect.objectContaining({ id: "ask-1", status: "pending" }),
      }),
    })
  )

  expect(
    await app.ask("orchestration.getThreadProjection", { threadId: chat })
  ).toMatchObject({
    value: { runtimeRequests: [{ id: "ask-1", status: "pending" }] },
  })

  // More than the agent offers is only this once.
  await send(app, "runtime-request.respond", {
    threadId: chat,
    requestId: "ask-1",
    decision: "acceptAlways",
  })
  await settle()
  expect(
    calls.find(({ command }) => command === "answer_request")?.args.answer
  ).toEqual({ type: "allow" })
  expect(
    await send(app, "runtime-request.respond", {
      threadId: chat,
      requestId: "ask-1",
      decision: "decline",
    })
  ).toMatchObject({
    cause: [{ error: { message: "This was answered already." } }],
  })
})

test("gives a question's answers to the agent by its own ids", async () => {
  const app = nextApp()
  sendPrompt(chat, FOLDER, prompt("m1"))
  await settle()
  const options = [{ label: "Red", description: "" }]
  await report({
    type: "question",
    id: "q",
    questions: [
      { id: "", header: "", text: "Color?", options, multiple: false },
      { id: "b", header: "B", text: "Which?", options, multiple: true },
    ],
  })
  await send(app, "runtime-request.respond", {
    threadId: chat,
    requestId: "q",
    answers: { "question-0": "Red", b: ["Red", ""] },
  })
  await settle()
  expect(
    calls.find(({ command }) => command === "answer_request")?.args.answer
  ).toEqual({ type: "answers", answers: { "": ["Red"], b: ["Red"] } })
})

function launch(rest: Row = {}): Row {
  command += 1
  return {
    commandId: `launch-${command}`,
    threadId: chat,
    projectId: "project-1",
    title: "Made up",
    generateTitle: true,
    modelSelection: selection,
    runtimeMode: "auto-accept-edits",
    interactionMode: "default",
    workspaceStrategy: { type: "root" },
    initialMessage: { messageId: "m1", text: "Build it", attachments: [] },
    ...rest,
  }
}

test("starts a chat in a project, with what the app chose", async () => {
  const app = nextApp()
  expect(await app.ask("orchestration.launchThread", launch())).toMatchObject({
    _tag: "Success",
    value: { threadId: chat, resumed: false, projection: { id: chat } },
  })
  await settle()
  expect(getChat()).toMatchObject({
    folder: FOLDER,
    turns: [
      {
        prompt: { id: "m1", access: "edits", effort: "high", text: "Build it" },
      },
    ],
  })
})

test("starts one in a worktree only when the project has it", async () => {
  const app = nextApp()
  const strategy = (worktreePath: string) => ({
    workspaceStrategy: { type: "existing_worktree", worktreePath },
  })
  expect(
    await app.ask("orchestration.launchThread", launch(strategy("/etc")))
  ).toMatchObject({
    cause: [{ error: { _tag: "OrchestrationV2ThreadLaunchError" } }],
  })
  expect(getChat()).toBeUndefined()

  await app.ask("orchestration.launchThread", launch(strategy(worktree.path)))
  expect(getChat()).toMatchObject({ folder: FOLDER, worktree: worktree.path })
})

test("never swaps a model that isn't there, nor a project", async () => {
  const app = nextApp()
  for (const wrong of [
    { modelSelection: { instanceId: "claudeAgent", model: "other" } },
    { projectId: "/etc" },
  ]) {
    expect(
      await app.ask("orchestration.launchThread", launch(wrong))
    ).toMatchObject({ _tag: "Failure" })
  }
  expect(getChat()).toBeUndefined()
})

test("lets a device that can only read change nothing", async () => {
  sendPrompt(chat, FOLDER, prompt("m1"))
  const app = nextApp(false)
  const refused = {
    cause: [{ error: { _tag: "EnvironmentAuthorizationError" } }],
  }
  expect(await send(app, "thread.delete", { threadId: chat })).toMatchObject(
    refused
  )
  expect(await app.ask("orchestration.launchThread", launch())).toMatchObject(
    refused
  )
  expect(await app.ask("assets.persistChatAttachments", {})).toMatchObject(
    refused
  )
  expect(getChat()).toBeDefined()
  expect(
    await app.ask("orchestration.getThreadProjection", { threadId: chat })
  ).toMatchObject({ _tag: "Success", value: { id: chat } })
})

test("takes images before the message they go with", async () => {
  const app = nextApp()
  sendPrompt(chat, FOLDER, prompt("m1"))
  await settle()
  await report(done)
  const uploaded = await app.ask("assets.persistChatAttachments", {
    threadId: chat,
    messageId: "m2",
    attachments: [
      {
        type: "image",
        name: "a.png",
        mimeType: "image/png",
        sizeBytes: 3,
        dataUrl: `data:image/png;base64,${btoa("abc")}`,
      },
    ],
  })
  expect(uploaded).toMatchObject({
    value: { attachments: [{ type: "image", name: "a.png", sizeBytes: 3 }] },
  })
  const { attachments } = uploaded.value as { attachments: Row[] }
  expect(
    await send(
      app,
      "message.dispatch",
      message("wrong-message", { attachments })
    )
  ).toMatchObject({ _tag: "Failure" })
  expect(
    await send(app, "message.dispatch", message("m2", { attachments }))
  ).toMatchObject({ _tag: "Success" })
  expect(getChat()?.turns.at(-1)?.prompt?.attachments).toMatchObject([
    { name: "a.png", kind: "image" },
  ])
})

test("describes rcode and its agents before anything else", async () => {
  const app = nextApp()
  const config = app.follow("subscribeServerConfig")
  await config()
  const { value } = await app.ask("server.getConfig")
  expect(value).toMatchObject({
    homeDirectory: HOME,
    environment: { label: "This Mac" },
  })
  const { providers } = value as { providers: Row[] }
  expect(
    providers.find(({ driver }) => driver === "claudeAgent")
  ).toMatchObject({ status: "ready", models: [{ slug: "opus" }] })
  expect(providers.find(({ driver }) => driver === "gemini")).toMatchObject({
    installed: false,
  })
  expect(await app.ask("terminal.open")).toMatchObject({
    cause: [{ error: { _tag: "EnvironmentAuthorizationError" } }],
  })
})
