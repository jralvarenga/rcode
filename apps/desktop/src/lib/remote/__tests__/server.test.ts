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
/** Reports events of the shells. */
const tellShell = new Map<string, (payload: unknown) => void>()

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
    tellShell.set(event as string, (payload) =>
      callbacks[handler as number]?.({ event, id: 1, payload })
    )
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
  save_chat_group: () => null,
  list_worktrees: () => [worktree],
  save_secrets: ({ secrets }) =>
    Object.fromEntries(
      Object.keys(secrets as Row).map((name) => [
        name,
        `/data/secrets/${"a".repeat(32)}`,
      ])
    ),
  workspace_branches: () => ({ current: "main", main: "main", names: [] }),
}
const stubs = {
  isTauri: true,
  window: globalThis,
  document: { activeElement: null },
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
const { closeLeftAgents, sendPrompt, useChatStore } = await import(
  "@/lib/chat/store"
)
const { usePreferences } = await import("@/lib/chat/preferences")
const { useProjectStore } = await import("@/lib/projects/store")
const { startRemote } = await import("@/lib/remote/server")
const { requestSecret } = await import("@/lib/orchestration/secrets")
const { offerAccount } = await import("@/lib/secrets/one-password")
const { z } = await import("zod")
const { addTerminal } = await import("@/lib/terminal/groups")
const { useTerminalStore } = await import("@/lib/terminal/store")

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
function connect(id: number, canOperate = true, canUseTerminals = canOperate) {
  frames.delete(id)
  onRemoteEvent?.({ type: "opened", id, canOperate, canUseTerminals })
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
    /** Cancels what was asked last. */
    interrupt: () => say({ _tag: "Interrupt", requestId: String(last) }),
    /** Loses the connection. */
    leave: () => onRemoteEvent?.({ type: "closed", id }),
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
const nextApp = (canOperate = true, canUseTerminals = canOperate) => {
  connection += 1
  return connect(connection, canOperate, canUseTerminals)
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
  // No agent starts before the ones left running are known.
  await closeLeftAgents()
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

test("sends a plan as T3 Code's plan card, waiting to be done", async () => {
  sendPrompt(chat, FOLDER, { ...prompt("m1"), mode: "plan" })
  await settle()
  await report({ type: "text", id: "a", delta: "# The plan" }, done)
  const thread = nextApp().follow("orchestration.subscribeThread", {
    threadId: chat,
  })
  const [snapshot] = await thread()
  const projection = (snapshot as { projection: Row }).projection
  expect(projection).toMatchObject({
    messages: [{ role: "user" }],
    plans: [
      {
        kind: "proposed_plan",
        status: "active",
        markdown: "# The plan",
        threadId: chat,
      },
    ],
  })
  expect(projection.messages).toHaveLength(1)
  const plan = (projection.plans as Row[])[0]
  expect(projection.turnItems).toContainEqual(
    expect.objectContaining({
      type: "proposed_plan",
      planId: plan?.id,
      markdown: "# The plan",
      streaming: false,
    })
  )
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
  expect(await app.ask("projects.writeFile")).toMatchObject({
    cause: [{ error: { _tag: "EnvironmentAuthorizationError" } }],
  })
})

const failure = (tag: string) => ({
  _tag: "Failure",
  cause: [{ error: { _tag: tag } }],
})

/** A shell as Rust keeps it, enough to follow what it writes. */
function openShell() {
  const shell = {
    text: "$ ",
    exitCode: null as number | null,
    clears: 0,
    grid: { cols: 80, rows: 24 },
    isOpen: false,
    id: "",
    write: (text: string) => {
      shell.text += text
      tellShell.get("terminal-news")?.({ id: shell.id })
    },
    end: (code: number) => {
      shell.exitCode = code
      shell.isOpen = false
      tellShell.get("terminal-news")?.({ id: shell.id })
      tellShell.get("terminal-ended")?.({ id: shell.id })
    },
  }
  Object.assign(answers, {
    list_terminals: () => [],
    list_own_terminals: () => [],
    start_terminal: ({ id }: Row) => {
      const isNew = !shell.isOpen
      if (isNew) Object.assign(shell, { id, text: "$ ", exitCode: null })
      shell.isOpen = true
      return isNew
    },
    follow_terminal: ({ cols, rows }: Row) => {
      if (cols && rows) Object.assign(shell.grid, { cols, rows })
      return { pid: 42, folder: FOLDER, openedAt: 1 }
    },
    unfollow_terminal: () => null,
    resize_followed: ({ cols, rows }: Row) => {
      Object.assign(shell.grid, { cols, rows })
      return null
    },
    write_terminal: () => null,
    clear_terminal: () => {
      shell.clears += 1
      return null
    },
    close_terminal: () => {
      shell.end(1)
      return null
    },
    tail_terminal: ({ after }: Row) => ({
      data: shell.text.slice((after as number | null) ?? 0),
      sequence: shell.text.length,
      isWhole: after === null,
      clears: shell.clears,
      exitCode: shell.exitCode,
      ...shell.grid,
    }),
  })
  return shell
}

test("runs a terminal in a chat, and follows it until it ends", async () => {
  sendPrompt(chat, FOLDER, prompt("m1"))
  const shell = openShell()
  const app = nextApp()
  const place = { threadId: chat, terminalId: "term-1" }
  const list = app.follow("subscribeTerminalMetadata")
  expect(await list()).toEqual([{ type: "snapshot", terminals: [] }])

  const output = app.follow("terminal.attach", {
    ...place,
    cwd: FOLDER,
    cols: 50,
    rows: 40,
  })
  expect(await output()).toMatchObject([
    {
      type: "snapshot",
      snapshot: {
        ...place,
        cwd: FOLDER,
        worktreePath: null,
        status: "running",
        pid: 42,
        history: "$ ",
        exitCode: null,
        sequence: 2,
        cols: 50,
        rows: 40,
      },
    },
  ])
  // It's in the chat's own drawer too, under an id of rcode's.
  const { groups } = useTerminalStore.getState()
  expect(groups).toMatchObject([
    { scope: chat, panes: [{ id: `${chat}~term-1`, folder: FOLDER }] },
  ])
  expect(await list()).toMatchObject([
    { type: "upsert", terminal: { ...place, status: "running" } },
  ])

  const typed = ["l", "s", "\r"].map((data) =>
    app.ask("terminal.write", { ...place, data })
  )
  expect(await Promise.all(typed)).toMatchObject(
    typed.map(() => ({ _tag: "Success" }))
  )
  const written = calls.filter(({ command }) => command === "write_terminal")
  expect(written.map(({ args }) => args.data)).toEqual(["l", "s", "\r"])
  // What the app's terminal answers by itself is told apart.
  await app.ask("terminal.write", { ...place, data: "\x1b[0n", reply: true })
  const viewer = calls.findLast(({ command }) => command === "follow_terminal")
  expect(
    calls.findLast(({ command }) => command === "write_terminal")?.args
  ).toMatchObject({ answersFor: viewer?.args.viewer })

  shell.write("a.txt\r\n")
  expect(await output()).toEqual([
    { type: "output", ...place, sequence: 9, data: "a.txt\r\n" },
  ])
  shell.end(3)
  expect(await output()).toEqual([
    { type: "exited", ...place, exitCode: 3, exitSignal: null },
  ])
  await settle(500)
  expect(await list()).toEqual([{ type: "remove", ...place }])
  expect(
    await app.ask("terminal.write", { ...place, data: "x" })
  ).toMatchObject(failure("TerminalNotRunningError"))

  // The same one can be started again, and who stayed sees it.
  expect(
    await app.ask("terminal.open", { ...place, cwd: FOLDER })
  ).toMatchObject({ value: { status: "running", history: "$ " } })
  expect(await output()).toMatchObject([{ type: "restarted", ...place }])
  await app.ask("terminal.close", place)
  expect(await output()).toEqual([{ type: "closed", ...place }])
})

test("keeps terminals to who may use them and to rcode's folders", async () => {
  sendPrompt(chat, FOLDER, prompt("m1"))
  openShell()
  const place = { threadId: chat, terminalId: "term-1", cwd: FOLDER }
  for (const app of [nextApp(false), nextApp(true, false)]) {
    for (const method of [
      "terminal.open",
      "terminal.attach",
      "terminal.observe",
      "terminal.write",
      "subscribeTerminalMetadata",
    ]) {
      expect(await app.ask(method, { ...place, data: "x" })).toMatchObject(
        failure("EnvironmentAuthorizationError")
      )
    }
  }
  const app = nextApp()
  expect(
    await app.ask("terminal.open", { ...place, cwd: "/etc" })
  ).toMatchObject(failure("EnvironmentAuthorizationError"))
  expect(
    await app.ask("terminal.open", { ...place, threadId: "made-up" })
  ).toMatchObject(failure("TerminalSessionLookupError"))
  expect(calls.some(({ command }) => command === "start_terminal")).toBe(false)

  // One of a project's page, which isn't in any chat.
  const scope = "project:app"
  const before = useTerminalStore.getState()
  useTerminalStore.setState((layout) =>
    addTerminal(layout, { id: "t1", scope, folder: FOLDER })
  )
  const shells = () =>
    useTerminalStore.getState().groups.filter((group) => group.scope === scope)
  const own = { threadId: scope, terminalId: "t1" }
  expect(await app.ask("terminal.write", { ...own, data: "x" })).toMatchObject(
    failure("TerminalNotRunningError")
  )
  expect(await app.ask("terminal.clear", own)).toMatchObject(
    failure("TerminalSessionLookupError")
  )
  await app.ask("terminal.close", own)
  expect(shells()).toHaveLength(1)
  expect(calls.some(({ command }) => command === "write_terminal")).toBe(false)
  useTerminalStore.setState(before)
})

const checkout = {
  root: FOLDER,
  branch: "fix",
  headSha: "a1",
  isDefault: false,
  hasRemote: true,
  files: [{ path: "a.ts", insertions: 2, deletions: 1 }],
  insertions: 2,
  deletions: 1,
  hasUpstream: false,
  ahead: 1,
  behind: 0,
  aheadOfDefault: 1,
}

test("follows a checkout, and says when git was used", async () => {
  let status = checkout
  Object.assign(answers, {
    checkout_status: () => status,
    pull_requests: () => [],
    checkout_refs: () => ({
      isRoot: true,
      hasRemote: true,
      refs: [
        ["main", false],
        ["fix", false],
        ["origin/main", true],
        ["origin/other", true],
      ].map(([name, isRemote]) => ({
        name,
        isRemote,
        remote: isRemote ? "origin" : null,
        upstream: null,
        isCurrent: name === "fix",
        isDefault: String(name).endsWith("main"),
        worktree: null,
      })),
    }),
    checkout_switch: () => {
      status = { ...checkout, branch: "main", isDefault: true }
      return "main"
    },
  })
  const app = nextApp()
  const events = app.follow("subscribeVcsStatus", { cwd: FOLDER })
  const [snapshot, remote] = await events()
  expect(snapshot).toMatchObject({
    _tag: "snapshot",
    local: {
      isRepo: true,
      refName: "fix",
      hasWorkingTreeChanges: true,
      workingTree: { files: checkout.files, insertions: 2, deletions: 1 },
    },
    remote: null,
  })
  expect(remote).toMatchObject({
    _tag: "remoteUpdated",
    remote: { hasUpstream: false, aheadCount: 1, pr: null },
  })

  const { value } = await app.ask("vcs.listRefs", { cwd: FOLDER, limit: 2 })
  expect(value).toMatchObject({
    isRepo: true,
    refs: [{ name: "fix", current: true }, { name: "main" }],
    nextCursor: 2,
    totalCount: 3,
  })
  expect(
    await app.ask("vcs.switchRef", { cwd: FOLDER, refName: "main" })
  ).toMatchObject({ value: { refName: "main" } })
  expect(await events()).toContainEqual(
    expect.objectContaining({
      _tag: "localUpdated",
      local: expect.objectContaining({ refName: "main", isDefaultRef: true }),
    })
  )

  // Nothing is checked out under an agent that is working.
  sendPrompt(chat, FOLDER, prompt("m1"))
  expect(
    await app.ask("vcs.switchRef", { cwd: FOLDER, refName: "fix" })
  ).toMatchObject(failure("GitCommandError"))
})

test("commits, pushes and opens a pull request once, step by step", async () => {
  const url = "https://github.com/a/app/pull/7"
  sendPrompt(chat, FOLDER, prompt("m1"))
  await settle()
  await report(done)
  Object.assign(answers, {
    checkout_status: () => checkout,
    pull_requests: () => [],
    checkout_commit: () => ({ sha: "abcdef1234", subject: "Fix it" }),
    checkout_push: () => ({
      isUpToDate: false,
      branch: "fix",
      upstream: "origin/fix",
      isNewUpstream: true,
    }),
    checkout_pull_request_context: () => ({
      base: "main",
      commits: "- Fix it",
      summary: "a.ts",
      patch: "",
    }),
    checkout_open_pull_request: () => url,
  })
  const input = {
    actionId: "action-1",
    cwd: FOLDER,
    action: "commit_push_pr",
    commitMessage: "Fix it",
    threadId: chat,
  }
  const reader = await nextApp(false).ask("git.runStackedAction", input)
  expect(reader).toMatchObject(failure("EnvironmentAuthorizationError"))

  const app = nextApp()
  const steps = app.follow("git.runStackedAction", input)
  const seen = await steps()
  expect(seen.at(-1)).toMatchObject({ kind: "phase_started", phase: "pr" })
  // The agent that writes the text works in a session of its own.
  const text = JSON.stringify({ title: "Fix it all", body: "## Summary" })
  await report({ type: "text", id: "a", delta: text }, done)
  seen.push(...(await steps()))
  expect(seen[0]).toMatchObject({
    kind: "action_started",
    phases: ["commit", "push", "pr"],
  })
  expect(seen.at(-1)).toMatchObject({
    kind: "action_finished",
    actionId: "action-1",
    result: {
      commit: { status: "created", commitSha: "abcdef1234" },
      push: { status: "pushed", setUpstream: true },
      pr: { status: "created", url, number: 7, baseBranch: "main" },
      toast: { title: "Created PR #7", cta: { kind: "open_pr", url } },
    },
  })
  expect(getChat()?.pullRequests).toMatchObject([{ url }])

  const before = calls.length
  const again = await app.follow("git.runStackedAction", input)()
  expect(again).toMatchObject([{ kind: "action_finished" }])
  expect(
    calls.slice(before).some(({ command }) => command === "checkout_commit")
  ).toBe(false)
  expect(
    calls.find(({ command }) => command === "checkout_open_pull_request")?.args
  ).toMatchObject({ title: "Fix it all", base: "main", head: "fix" })
})

test("says which step failed, without a token in the address", async () => {
  Object.assign(answers, {
    checkout_status: () => ({ ...checkout, files: [] }),
    pull_requests: () => [],
    checkout_push: () => {
      throw "unable to access 'https://me:secret@github.com/a/app/'"
    },
  })
  const app = nextApp()
  const input = { actionId: "action-2", cwd: FOLDER, action: "push" }
  const events = await app.follow("git.runStackedAction", input)()
  expect(events.at(-1)).toMatchObject({
    kind: "action_failed",
    phase: "push",
    message: "unable to access 'https://github.com/a/app/'",
  })
})

test("stops a push the app cancels, but not when the app is gone", async () => {
  for (const isCanceled of [true, false]) {
    calls.length = 0
    let finish: (value: unknown) => void = () => undefined
    Object.assign(answers, {
      checkout_status: () => ({ ...checkout, files: [] }),
      pull_requests: () => [],
      checkout_cancel_push: () => null,
      checkout_push: () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    })
    const app = nextApp()
    const actionId = `action-cancel-${isCanceled}`
    app.follow("git.runStackedAction", {
      actionId,
      cwd: FOLDER,
      action: "push",
    })
    await settle()
    expect(calls.some(({ command }) => command === "checkout_push")).toBe(true)
    if (isCanceled) app.interrupt()
    else app.leave()
    await settle()
    const stops = calls.filter(
      ({ command }) => command === "checkout_cancel_push"
    )
    expect(stops.map(({ args }) => args)).toEqual(
      isCanceled ? [{ actionId }] : []
    )
    finish({
      isUpToDate: false,
      branch: "fix",
      upstream: "origin/fix",
      isNewUpstream: false,
    })
    await settle()
  }
})

test("keeps git and diffs out of the home folder", async () => {
  const app = nextApp()
  for (const [method, rest] of [
    ["vcs.init", {}],
    ["review.getDiffPreview", {}],
    ["vcs.pull", {}],
  ] as const) {
    expect(await app.ask(method, { cwd: HOME, ...rest })).toMatchObject(
      failure("EnvironmentAuthorizationError")
    )
  }
  expect(calls.some(({ command }) => command === "checkout_init")).toBe(false)
  answers.checkout_init = () => {
    throw "no"
  }
  expect(await app.ask("vcs.init", { cwd: FOLDER })).toMatchObject(
    failure("VcsProcessExitError")
  )
})

test("forgets the worktrees of a project that was removed", async () => {
  const app = nextApp()
  answers.checkout_status = () => checkout
  const ask = () => app.ask("vcs.refreshStatus", { cwd: worktree.path })
  expect(await ask()).toMatchObject({ _tag: "Success" })
  useProjectStore.setState({ projects: [] })
  expect(await ask()).toMatchObject({ _tag: "Failure" })
})

test("opens a terminal again only once the one closed is gone", async () => {
  sendPrompt(chat, FOLDER, prompt("m1"))
  const shell = openShell()
  const app = nextApp()
  const place = { threadId: chat, terminalId: "term-1", cwd: FOLDER }
  const starts = () =>
    calls.filter(({ command }) => command === "start_terminal").length
  answers.close_terminal = () => null
  await app.ask("terminal.open", place)
  const before = starts()
  await app.ask("terminal.close", place)
  const again = app.ask("terminal.open", place)
  await settle()
  expect(starts()).toBe(before)
  tellShell.get("terminal-ended")?.({ id: shell.id })
  await again
  expect(starts()).toBe(before + 1)
})

test("shows the diffs of a checkout, also to who can only read", async () => {
  const source = {
    kind: "branch-range",
    commit: null,
    subject: null,
    base: "origin/main",
    head: "fix",
    mergeBase: "b".repeat(40),
    diff: "diff --git a/a.ts b/a.ts\n",
    hash: "h1",
    isCut: false,
    files: [
      {
        path: "a.ts",
        previousPath: null,
        change: "change",
        additions: 2,
        deletions: 1,
      },
    ],
  }
  Object.assign(answers, {
    review_diffs: () => [source],
    review_file: () => ({ before: "a", after: "b" }),
    review_commits: () => {
      throw "There is no branch or commit called nope."
    },
  })
  const app = nextApp(false)
  expect(
    await app.ask("review.getDiffPreview", {
      cwd: FOLDER,
      sourceKind: "branch-range",
      ignoreWhitespace: true,
    })
  ).toMatchObject({
    value: {
      cwd: FOLDER,
      sources: [
        {
          id: "branch-range",
          title: "Changes vs origin/main",
          baseRef: "origin/main",
          headRef: "fix",
          diffHash: "h1",
          truncated: false,
          files: [{ path: "a.ts", changeType: "change", additions: 2 }],
        },
      ],
    },
  })
  expect(
    calls.find(({ command }) => command === "review_diffs")?.args
  ).toMatchObject({
    request: { kinds: ["branch-range"], ignoresWhitespace: true, paths: [] },
  })
  expect(
    await app.ask("review.getDiffFileContents", {
      cwd: FOLDER,
      sourceKind: "working-tree",
      changeType: "change",
      baseRef: "HEAD",
      headRef: null,
      oldPath: "a.ts",
      newPath: "a.ts",
    })
  ).toMatchObject({ value: { oldContents: "a", newContents: "b" } })
  expect(
    await app.ask("review.getBranchCommits", { cwd: FOLDER, baseRef: "nope" })
  ).toMatchObject(failure("GitCommandError"))
  expect(await app.ask("review.getDiffPreview", { cwd: "/etc" })).toMatchObject(
    failure("EnvironmentAuthorizationError")
  )
})

test("moves a chat to a worktree git lists, and to no other folder", async () => {
  sendPrompt(chat, FOLDER, prompt("m1"))
  await settle()
  const app = nextApp()
  const move = (worktreePath: string | null) =>
    send(app, "thread.metadata.update", {
      threadId: chat,
      branch: "fix",
      worktreePath,
    })
  expect(await move(worktree.path)).toMatchObject({ _tag: "Failure" })
  await report(done)
  expect(await move("/etc")).toMatchObject({ _tag: "Failure" })
  expect(await move(worktree.path)).toMatchObject({ _tag: "Success" })
  expect(getChat()).toMatchObject({ folder: FOLDER, worktree: worktree.folder })
  expect(await move(null)).toMatchObject({ _tag: "Success" })
  expect(getChat()?.worktree).toBeUndefined()
})

test("makes, opens and removes branches and worktrees", async () => {
  const pr = {
    number: 7,
    title: "Fix it",
    url: "https://github.com/a/app/pull/7",
    baseRef: "main",
    headRef: "fix",
    state: "draft",
  }
  const wasListed = answers.list_worktrees
  Object.assign(answers, {
    checkout_status: () => checkout,
    pull_requests: () => [pr],
    checkout_fetch: () => null,
    checkout_init: () => null,
    checkout_create_branch: () => null,
    switch_branch: () => null,
    create_worktree: () => worktree,
    remove_worktree: () => null,
    checkout_pull_request: () => null,
    checkout_pull: () => ({
      isUpToDate: true,
      branch: "fix",
      upstream: "origin/fix",
    }),
    review_commits: () => ({
      commits: [
        {
          sha: "abcdef1",
          subject: "Fix it",
          committedAt: "2026-01-01T00:00:00Z",
        },
      ],
      isCut: false,
    }),
  })
  const app = nextApp()
  const cwd = FOLDER
  const value = async (method: string, input: Row = {}) => {
    const exit = await app.ask(method, { cwd, ...input })
    expect(exit).toMatchObject({ _tag: "Success" })
    return exit.value
  }
  expect(await app.follow("subscribeVcsBranch", { cwd })()).toEqual([
    { refName: "fix", isRepo: true },
  ])
  expect(await value("vcs.refreshStatus")).toMatchObject({ refName: "fix" })
  expect(await value("vcs.refreshStatus", { omitResult: true })).toEqual({
    omitted: true,
  })
  await value("vcs.refreshBranch")
  await value("vcs.init")
  expect(await value("vcs.pull")).toMatchObject({
    status: "skipped_up_to_date",
  })
  for (const switchRef of [true, false]) {
    expect(await value("vcs.createRef", { refName: "new", switchRef })).toEqual(
      { refName: "new" }
    )
  }
  expect(
    await value("vcs.createWorktree", {
      refName: "main",
      newRefName: "fix",
      path: "/anywhere/else",
    })
  ).toEqual({ worktree: { path: worktree.folder, refName: "fix" } })
  // Where it goes is never up to the device.
  expect(
    JSON.stringify(calls.find(({ command }) => command === "create_worktree"))
  ).not.toContain("/anywhere/else")

  expect(
    await value("git.resolvePullRequest", { reference: "#7" })
  ).toMatchObject({ pullRequest: { number: 7, state: "open" } })
  for (const mode of ["local", "worktree"]) {
    expect(
      await value("git.preparePullRequestThread", { reference: "7", mode })
    ).toMatchObject({
      worktreePath: mode === "local" ? null : worktree.folder,
    })
  }
  // Asked again, it opens the worktree made the first time.
  const path = "/trees/app/pr-7"
  answers.list_worktrees = () => [
    { ...worktree, path, folder: path, branch: pr.headRef },
  ]
  calls.length = 0
  const again = { reference: "7", mode: "worktree" }
  expect(await value("git.preparePullRequestThread", again)).toMatchObject({
    worktreePath: path,
    isOnPullRequestHead: true,
  })
  expect(calls.some(({ command }) => command === "create_worktree")).toBe(false)
  answers.checkout_pull_request = () => {
    throw "Not possible to fast-forward"
  }
  expect(await value("git.preparePullRequestThread", again)).toMatchObject({
    worktreePath: path,
    isOnPullRequestHead: false,
  })
  answers.list_worktrees = wasListed as never
  expect(await value("review.getBranchCommits")).toMatchObject({
    commits: [{ sha: "abcdef1" }],
    truncated: false,
  })
  answers.list_worktrees = () => [{ ...worktree, path: FOLDER, isMain: true }]
  expect(
    await app.ask("vcs.removeWorktree", { cwd, path: FOLDER })
  ).toMatchObject(failure("GitCommandError"))
  answers.list_worktrees = wasListed as never
  await value("vcs.removeWorktree", { path: worktree.path })

  const reader = nextApp(false)
  for (const method of ["vcs.pull", "vcs.init", "vcs.switchRef"]) {
    expect(await reader.ask(method, { cwd, refName: "x" })).toMatchObject(
      failure("EnvironmentAuthorizationError")
    )
  }
})

/** T3 Code's `secret_request` item (contracts/orchestrationV2.ts), field by field. */
const nonEmpty = z
  .string()
  .refine((text) => text.trim() === text && text !== "")
const secretItemSchema = z.strictObject({
  id: nonEmpty,
  threadId: nonEmpty,
  runId: nonEmpty,
  nodeId: nonEmpty,
  providerThreadId: z.null(),
  providerTurnId: z.null(),
  nativeItemRef: z.null(),
  parentItemId: z.null(),
  ordinal: z.number().int(),
  status: z.enum(["waiting", "completed", "cancelled"]),
  title: nonEmpty,
  startedAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime(),
  type: z.literal("secret_request"),
  label: nonEmpty,
  reason: z.string(),
  url: z.string().optional(),
  placeholder: z.string().optional(),
  delivery: z.literal("file").optional(),
  fields: z
    .array(
      z.strictObject({
        name: nonEmpty,
        label: nonEmpty,
        placeholder: z.string().optional(),
        secret: z.boolean().optional(),
        optional: z.boolean().optional(),
      })
    )
    .optional(),
  secretStatus: z.enum(["pending", "saved", "declined", "cancelled"]),
})

const KEY = "dk_made_up_for_this_test"

/** Asks for a secret from the reply in progress, as the tool does. */
function askForSecret(fields = [{ name: "value", label: "Deploy key" }]) {
  return requestSecret(
    chat,
    {
      turnId: getChat()?.turns.at(-1)?.id ?? "",
      label: "Deploy key",
      reason: "To deploy",
      url: "https://example.com/keys",
      fields: fields.map((field) => ({ ...field, placeholder: "dk_" })),
      isSingle: fields.length === 1,
    },
    60_000
  )
}

const secretItems = (news: Row[]) =>
  news.flatMap(({ event }) => {
    const { type, payload } = (event ?? {}) as Row
    return type === "turn-item.updated" &&
      (payload as Row).type === "secret_request"
      ? [payload as Row]
      : []
  })

test("shows a secret card as T3 Code's item, and saves the answer here", async () => {
  const app = nextApp()
  sendPrompt(chat, FOLDER, prompt("m1"))
  await settle()
  const thread = app.follow("orchestration.subscribeThread", { threadId: chat })
  await thread()
  const asked = askForSecret()
  const [item] = secretItems(await thread())
  expect(secretItemSchema.parse(item)).toMatchObject({
    status: "waiting",
    label: "Deploy key",
    placeholder: "dk_",
    delivery: "file",
    secretStatus: "pending",
  })
  expect(item).not.toHaveProperty("fields")

  expect(
    await app.ask("secrets.answerRequest", {
      threadId: chat,
      turnItemId: item?.id,
      answer: { type: "save", secret: KEY },
    })
  ).toMatchObject({ _tag: "Success" })
  expect(await asked).toMatchObject({ status: "saved" })
  const [answered] = secretItems(await thread())
  expect(secretItemSchema.parse(answered)).toMatchObject({
    status: "completed",
    secretStatus: "saved",
  })
  // The key only went to the command that writes its file.
  const sent = calls.filter((call) => JSON.stringify(call).includes(KEY))
  expect(sent.map(({ command }) => command)).toEqual(["save_secrets"])
  const out = JSON.stringify([frames.get(connection), useChatStore.getState()])
  expect(out).not.toContain(KEY)

  expect(
    await app.ask("secrets.answerRequest", {
      threadId: chat,
      turnItemId: item?.id,
      answer: { type: "decline" },
    })
  ).toMatchObject({
    cause: [
      { error: { _tag: "SecretRequestError", reason: "already_answered" } },
    ],
  })
})

test("a card with several values takes them by field, and nothing else", async () => {
  const app = nextApp()
  sendPrompt(chat, FOLDER, prompt("m1"))
  await settle()
  const asked = askForSecret([
    { name: "user", label: "User" },
    { name: "token", label: "Token" },
  ])
  const projection = (await app.ask("orchestration.getThreadProjection", {
    threadId: chat,
  })) as { value: { turnItems: Row[] } }
  const item = projection.value.turnItems.find(
    ({ type }) => type === "secret_request"
  )
  expect(secretItemSchema.parse(item).fields).toHaveLength(2)
  const answer = (rest: Row) =>
    app.ask("secrets.answerRequest", {
      threadId: chat,
      turnItemId: item?.id,
      answer: { type: "save", ...rest },
    })
  const mismatch = {
    cause: [
      { error: { _tag: "SecretRequestError", reason: "fields_mismatch" } },
    ],
  }
  expect(await answer({ secret: KEY })).toMatchObject(mismatch)
  expect(await answer({ values: { user: "me", other: KEY } })).toMatchObject(
    mismatch
  )
  // None of those failures said what was typed.
  expect(JSON.stringify(frames.get(connection))).not.toContain(KEY)
  expect(await answer({ values: { user: "me", token: KEY } })).toMatchObject({
    _tag: "Success",
  })
  expect(await asked).toMatchObject({ status: "saved" })
})

test("a card and a pasted key take a reference to an account that is on", async () => {
  const app = nextApp()
  const config = app.follow("subscribeServerConfig")
  await config()
  const account = { id: "acme.1password.com", label: "me@acme.com" }
  offerAccount(account, true)
  expect(await config()).toMatchObject([
    {
      type: "settingsUpdated",
      payload: {
        settings: {
          secretProviders: {
            "acme-1password-com": {
              kind: "one_password",
              label: account.label,
              config: { account: account.id },
            },
          },
        },
      },
    },
  ])

  sendPrompt(chat, FOLDER, prompt("m1"))
  await settle()
  const asked = askForSecret()
  const answer = (provider: string, reference: string) =>
    app.ask("secrets.answerRequest", {
      threadId: chat,
      turnItemId: `request:${getChat()?.requests[0]?.id}`,
      answer: { type: "reference", reference: { provider, reference } },
    })
  const unreadable = {
    cause: [{ error: { reason: "reference_unreadable" } }],
  }
  const reference = "op://a/b/c"
  expect(await answer("other", reference)).toMatchObject(unreadable)
  expect(await answer("acme-1password-com", "--help")).toMatchObject(unreadable)
  expect(calls.some(({ command }) => command === "save_secrets")).toBe(false)
  expect(await answer("acme-1password-com", reference)).toMatchObject({
    _tag: "Success",
  })
  expect(await asked).toMatchObject({ status: "saved" })
  expect(
    await app.ask("secrets.storePasted", {
      threadId: chat,
      reference: { provider: "acme-1password-com", reference },
    })
  ).toMatchObject({ _tag: "Success" })
  const saved = calls.filter(({ command }) => command === "save_secrets")
  expect(saved.map(({ args }) => args)).toMatchObject([
    { secrets: { value: { reference, account: account.id } } },
    { secrets: { value: { reference, account: account.id } } },
  ])
  offerAccount(account, false)
})

test("a declined card says so on the device", async () => {
  const app = nextApp()
  sendPrompt(chat, FOLDER, prompt("m1"))
  await settle()
  const thread = app.follow("orchestration.subscribeThread", { threadId: chat })
  await thread()
  const asked = askForSecret()
  const [item] = secretItems(await thread())
  await app.ask("secrets.answerRequest", {
    threadId: chat,
    turnItemId: item?.id,
    answer: { type: "decline" },
  })
  expect(await asked).toMatchObject({ status: "declined" })
  expect(secretItems(await thread())).toMatchObject([
    { status: "cancelled", secretStatus: "declined" },
  ])
})

test("a device that can only read can't answer a card nor store a key", async () => {
  sendPrompt(chat, FOLDER, prompt("m1"))
  await settle()
  void askForSecret()
  const app = nextApp(false)
  const refused = {
    cause: [{ error: { _tag: "EnvironmentAuthorizationError" } }],
  }
  expect(
    await app.ask("secrets.answerRequest", {
      threadId: chat,
      turnItemId: `request:${getChat()?.requests[0]?.id}`,
      answer: { type: "save", secret: KEY },
    })
  ).toMatchObject(refused)
  expect(
    await app.ask("secrets.storePasted", { threadId: chat, value: KEY })
  ).toMatchObject(refused)
  expect(calls.some(({ command }) => command === "save_secrets")).toBe(false)
  expect(getChat()?.requests).toHaveLength(1)
})

test("keeps a key pasted in an app out of the chat", async () => {
  sendPrompt(chat, FOLDER, prompt("m1"))
  await settle()
  const app = nextApp()
  expect(
    await app.ask("secrets.storePasted", { threadId: chat, value: KEY })
  ).toMatchObject({
    _tag: "Success",
    value: { file: `/data/secrets/${"a".repeat(32)}` },
  })
  expect(
    await app.ask("secrets.storePasted", { threadId: "gone", value: KEY })
  ).toMatchObject({ cause: [{ error: { reason: "not_found" } }] })
  expect(JSON.stringify(useChatStore.getState())).not.toContain(KEY)
})

test("a webhook and a paired computer can't pass for each other", async () => {
  const answered = async (event: Record<string, unknown>) => {
    calls.length = 0
    onRemoteEvent?.({ type: "asked", ...event })
    for (let tries = 0; tries < 50; tries += 1) {
      const answer = calls.find(({ command }) => command === "remote_answer")
      if (answer) return answer.args
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    throw new Error("It was never answered")
  }
  // A computer naming the webhooks' method reaches only computers' methods.
  const forged = await answered({
    id: 901,
    from: "computer",
    method: "deliver",
    payload: { hookId: "wf-a.b", request: {} },
  })
  expect(forged.error).toBeString()
  expect(JSON.stringify(forged)).not.toContain("accepted")
  // A webhook never reaches what computers may ask.
  const reached = await answered({
    id: 902,
    from: "hook",
    method: "describe",
    payload: {},
  })
  expect(reached).toMatchObject({
    answer: null,
    error: "Webhooks only deliver.",
  })
})

test("puts a chat in a group by its id, and only from the group the app saw", async () => {
  const { useGroupStore } = await import("@/lib/chat/groups")
  useGroupStore.setState({ groups: [] })
  sendPrompt(chat, FOLDER, prompt("m1"))
  await settle()
  await report(done)
  const app = nextApp()
  const group = { id: "launch", name: "Launch", icon: { color: "teal" } }
  expect(
    await send(app, "thread.group.set", {
      threadId: chat,
      group,
      expectedGroup: null,
    })
  ).toMatchObject({ _tag: "Success" })
  expect(useGroupStore.getState().groups).toMatchObject([
    { id: "launch", name: "Launch", color: "teal" },
  ])
  expect(getChat()?.groupId).toBe("launch")

  const shell = app.follow("orchestration.subscribeShell")
  const [first] = await shell()
  expect(JSON.stringify(first)).toContain('"group":{"id":"launch"')

  // Another device changed it meanwhile.
  expect(
    await send(app, "thread.group.set", {
      threadId: chat,
      group: null,
      expectedGroup: { id: "other", name: "Other" },
    })
  ).toMatchObject({ _tag: "Failure" })
  expect(getChat()?.groupId).toBe("launch")
  expect(
    await send(app, "thread.group.set", { threadId: chat, group: null })
  ).toMatchObject({ _tag: "Success" })
  expect(getChat()?.groupId).toBeUndefined()
  // Taking its chats out never deletes a group.
  expect(useGroupStore.getState().groups).toHaveLength(1)
})

test("moves a chat out of its project only from where the app saw it", async () => {
  sendPrompt(chat, FOLDER, prompt("m1"))
  await settle()
  const app = nextApp()
  const move = (expectedProjectId: string) =>
    send(app, "thread.workspace.move", {
      threadId: chat,
      projectId: "rcode:chats",
      worktreePath: null,
      expectedProjectId,
      expectedWorktreePath: null,
    })
  // Not while its agent works.
  expect(await move("project-1")).toMatchObject({ _tag: "Failure" })
  await report(done)
  expect(await move("rcode:chats")).toMatchObject({ _tag: "Failure" })
  expect(getChat()?.folder).toBe(FOLDER)
  expect(await move("project-1")).toMatchObject({ _tag: "Success" })
  expect(getChat()?.folder).toBeUndefined()
  expect(getChat()?.projectMoves).toHaveLength(1)
})

const draftOf = () => useChatStore.getState().drafts[chat]
const { isPlanning } = await import("@/lib/remote/plan-mode")
const { modeMentions, toToken } = await import("@/lib/chat/mentions")
const shellThread = (news: Row[]) =>
  news
    .map((item) => item.thread as Row | undefined)
    .findLast((thread) => thread?.id === chat)

test("plans in a chat from a device, and does the plan once asked", async () => {
  const app = nextApp()
  sendPrompt(chat, FOLDER, prompt("m1"))
  await settle()
  await report(done)
  const shell = app.follow("orchestration.subscribeShell")
  await shell()

  expect(
    await send(app, "thread.interaction-mode.set", {
      threadId: chat,
      interactionMode: "plan",
    })
  ).toMatchObject({ _tag: "Success" })
  // The desktop composer shows it as its own Plan.
  expect(isPlanning(draftOf())).toBe(true)
  expect(shellThread(await shell())).toMatchObject({ interactionMode: "plan" })

  await send(app, "message.dispatch", message("m2"))
  await settle()
  expect(getChat()?.turns.at(-1)?.prompt).toMatchObject({
    id: "m2",
    mode: "plan",
  })
  // It goes on planning until it's turned off.
  expect(isPlanning(draftOf())).toBe(true)
  await report({ type: "planDocument", id: "p", delta: "# Ship it" }, done)
  expect(shellThread(await shell())).toMatchObject({
    hasActionableProposedPlan: true,
  })
  const projection = (await app.ask("orchestration.getThreadProjection", {
    threadId: chat,
  })) as { value: { plans: Row[]; thread: Row } }
  const [plan] = projection.value.plans
  expect(plan).toMatchObject({ kind: "proposed_plan", status: "active" })
  expect(projection.value.thread).toMatchObject({ interactionMode: "plan" })

  await send(
    app,
    "message.dispatch",
    message("m3", {
      text: "PLEASE IMPLEMENT THIS PLAN:\n# Ship it",
      sourcePlanRef: { threadId: chat, planId: plan?.id },
    })
  )
  await settle()
  expect(getChat()?.turns.at(-1)?.prompt?.mode).toBeUndefined()
  expect(isPlanning(draftOf())).toBe(false)
  const after = (await app.ask("orchestration.getThreadProjection", {
    threadId: chat,
  })) as { value: { plans: Row[]; thread: Row } }
  expect(after.value.plans[0]).toMatchObject({ status: "completed" })
  expect(after.value.thread).toMatchObject({ interactionMode: "default" })
})

test("keeps what the person wrote when plan mode turns on and off", async () => {
  const app = nextApp()
  sendPrompt(chat, FOLDER, prompt("m1"))
  await settle()
  await report(done)
  useChatStore.setState(({ drafts }) => ({
    drafts: {
      ...drafts,
      [chat]: { text: "half a thought", attachments: [], updatedAt: 1 },
    },
  }))
  const shell = app.follow("orchestration.subscribeShell")
  await shell()
  // Picked on this computer, it shows on the device.
  useChatStore.setState(({ drafts }) => ({
    drafts: {
      ...drafts,
      [chat]: {
        text: `${toToken(modeMentions.plan)} half a thought`,
        mentions: [modeMentions.plan],
        attachments: [],
        updatedAt: 2,
      },
    },
  }))
  expect(shellThread(await shell())).toMatchObject({ interactionMode: "plan" })
  await send(app, "thread.interaction-mode.set", {
    threadId: chat,
    interactionMode: "default",
  })
  expect(draftOf()).toMatchObject({ text: "half a thought", mentions: [] })
  await send(app, "thread.interaction-mode.set", {
    threadId: chat,
    interactionMode: "plan",
  })
  expect(isPlanning(draftOf())).toBe(true)
  expect(draftOf()?.text.endsWith("half a thought")).toBe(true)
  expect(
    await send(app, "thread.interaction-mode.set", {
      threadId: chat,
      interactionMode: "chaos",
    })
  ).toMatchObject(failure("OrchestrationV2DispatchCommandError"))
  expect(
    await send(nextApp(false), "thread.interaction-mode.set", {
      threadId: chat,
      interactionMode: "default",
    })
  ).toMatchObject(failure("EnvironmentAuthorizationError"))
  expect(isPlanning(draftOf())).toBe(true)
})

test("starts a chat in plan mode, and streams its plan as it's written", async () => {
  const app = nextApp()
  expect(
    await app.ask(
      "orchestration.launchThread",
      launch({ interactionMode: "plan" })
    )
  ).toMatchObject({ _tag: "Success" })
  await settle()
  expect(getChat()?.turns[0]?.prompt?.mode).toBe("plan")
  expect(isPlanning(draftOf())).toBe(true)

  const thread = app.follow("orchestration.subscribeThread", {
    threadId: chat,
  })
  await report({ type: "planDocument", id: "p", delta: "# Step" })
  await thread()
  await report({ type: "planDocument", id: "p", delta: " one" })
  const news = await thread()
  const delta = news.find((item) => item.kind === "text-delta")
  expect(delta).toMatchObject({
    target: "plan",
    offset: "# Step".length,
    chunk: " one",
  })
  expect(String(delta?.id)).toStartWith("proposed:")
  // The plan isn't sent again whole as it grows.
  expect(
    news.some(
      (item) => (item.event as Row | undefined)?.type === "plan.updated"
    )
  ).toBe(false)
})

/** What Rust answered last for a command, and what it was asked. */
function fakeRust(command: string, answer: (args: Row) => unknown) {
  answers[command] = answer
  return () =>
    calls.filter((call) => call.command === command).map(({ args }) => args)
}

test("lists, searches and reads a checkout's files", async () => {
  const listed = fakeRust("workspace_entries", () => ({
    entries: [
      { path: "src", kind: "directory" },
      { path: ".env", kind: "file", isIgnored: true },
    ],
    isCut: false,
  }))
  const searched = fakeRust("search_workspace", () => ({
    entries: [{ path: "src/main.rs", kind: "file" }],
    isCut: true,
  }))
  const read = fakeRust("read_workspace_file", ({ request }) => {
    const { path } = request as { path: string }
    if (path === "logo.png") return { kind: "binary", path }
    if (path === "gone.md") return { kind: "missing", path }
    return { kind: "text", path, text: "hi", size: 2, isCut: false }
  })
  const reader = nextApp(false)
  expect(
    await reader.ask("projects.listEntries", { cwd: FOLDER, directoryPath: "" })
  ).toMatchObject({
    _tag: "Success",
    value: {
      entries: [
        { path: "src", kind: "directory" },
        { path: ".env", kind: "file", ignored: true },
      ],
      truncated: false,
    },
  })
  expect(listed().at(-1)).toEqual({ folder: FOLDER, directory: "" })
  expect(
    await reader.ask("projects.searchEntries", {
      cwd: FOLDER,
      query: "main",
      limit: 20,
      imageOnly: null,
    })
  ).toMatchObject({
    value: { entries: [{ path: "src/main.rs" }], truncated: true },
  })
  expect(searched().at(-1)).toMatchObject({
    request: { query: "main", limit: 20, imagesOnly: false },
  })
  expect(
    await reader.ask("projects.readFile", {
      cwd: FOLDER,
      relativePath: "src/main.rs",
    })
  ).toMatchObject({
    value: { relativePath: "src/main.rs", contents: "hi", byteLength: 2 },
  })
  // Only a device that may use terminals reads what git ignores.
  expect(read().at(-1)).toMatchObject({ request: { readsIgnored: false } })
  await nextApp(true, true).ask("projects.readFile", {
    cwd: FOLDER,
    relativePath: ".env",
  })
  expect(read().at(-1)).toMatchObject({ request: { readsIgnored: true } })
  expect(
    await reader.ask("projects.readFile", {
      cwd: FOLDER,
      relativePath: "logo.png",
    })
  ).toMatchObject({
    cause: [
      {
        error: {
          _tag: "ProjectReadFileError",
          failure: "binary_file",
          cwd: FOLDER,
          relativePath: "logo.png",
        },
      },
    ],
  })
  expect(
    await reader.ask("projects.readFile", {
      cwd: FOLDER,
      relativePath: "gone.md",
      allowMissing: true,
    })
  ).toMatchObject({ value: { exists: false, contents: "" } })
})

test("keeps files to rcode's checkouts, and writes only for who may", async () => {
  const listed = fakeRust("workspace_entries", () => ({
    entries: [],
    isCut: false,
  }))
  const read = fakeRust("read_workspace_file", () => {
    throw "Paths can't leave the folder."
  })
  const written = fakeRust("write_workspace_file", ({ request }) => ({
    kind: (request as Row).ifRevisions ? "changed" : "saved",
    path: (request as Row).path,
  }))
  const app = nextApp()
  for (const cwd of [HOME, "/etc", `${FOLDER}/../other`]) {
    expect(await app.ask("projects.listEntries", { cwd })).toMatchObject(
      failure("EnvironmentAuthorizationError")
    )
  }
  expect(listed()).toHaveLength(0)
  expect(
    await app.ask("projects.readFile", {
      cwd: FOLDER,
      relativePath: "../secret",
    })
  ).toMatchObject({
    cause: [
      {
        error: {
          _tag: "ProjectReadFileError",
          failure: "operation_failed",
          message: "Paths can't leave the folder.",
        },
      },
    ],
  })
  expect(read()).toHaveLength(1)

  const file = { cwd: FOLDER, relativePath: "PLAN.md", contents: "# Plan" }
  expect(await nextApp(false).ask("projects.writeFile", file)).toMatchObject({
    cause: [
      {
        error: {
          _tag: "EnvironmentAuthorizationError",
          requiredPermission: "filesystem:write",
        },
      },
    ],
  })
  expect(written()).toHaveLength(0)
  expect(await app.ask("projects.writeFile", file)).toMatchObject({
    value: { relativePath: "PLAN.md" },
  })
  expect(written().at(-1)).toMatchObject({
    folder: FOLDER,
    request: { path: "PLAN.md", contents: "# Plan", isBase64: false },
  })
  expect(
    await app.ask("projects.writeFile", { ...file, ifRevisions: ["1:abc"] })
  ).toMatchObject({
    cause: [
      {
        error: { _tag: "ProjectWriteFileError", failure: "changed_on_disk" },
      },
    ],
  })
})

test("gives an image's address only for files a chat can show", async () => {
  const minted = fakeRust("remote_asset", () => ({
    relativeUrl: "/api/assets/token/a.png",
    expiresAt: 5,
    name: "a.png",
  }))
  const app = nextApp(false)
  sendPrompt(chat, FOLDER, {
    ...prompt("m1"),
    attachments: [
      {
        id: "shot",
        chatId: chat,
        name: "a.png",
        size: 3,
        type: "image/png",
        kind: "image",
        saved: "copy-a.png",
      },
    ],
  })
  await settle()
  expect(
    await app.ask("assets.createUrl", {
      resource: { _tag: "attachment", attachmentId: "shot" },
    })
  ).toMatchObject({
    _tag: "Success",
    value: { relativeUrl: "/api/assets/token/a.png", expiresAt: 5 },
  })
  // For this connection only, which Rust checks again.
  expect(minted().at(-1)).toEqual({
    connection,
    source: { kind: "attachment", chatId: chat, saved: "copy-a.png" },
  })

  await app.ask("assets.createUrl", {
    resource: {
      _tag: "media-file",
      threadId: chat,
      path: `${FOLDER}/docs/shot.png`,
    },
  })
  expect(minted().at(-1)).toMatchObject({
    source: {
      kind: "reply",
      chatId: chat,
      folder: FOLDER,
      otherFolders: [],
      path: `${FOLDER}/docs/shot.png`,
      readsIgnored: false,
    },
  })
  await app.ask("assets.createUrl", {
    resource: { _tag: "draft-workspace-file", cwd: FOLDER, path: "a.png" },
  })
  expect(minted().at(-1)).toMatchObject({
    source: {
      kind: "workspace",
      folder: FOLDER,
      path: "a.png",
      readsIgnored: false,
    },
  })

  const count = minted().length
  const missing = { _tag: "attachment", attachmentId: "nobody" }
  expect(
    await app.ask("assets.createUrl", { resource: missing })
  ).toMatchObject({
    cause: [
      { error: { _tag: "AssetAttachmentNotFoundError", resource: missing } },
    ],
  })
  expect(
    await app.ask("assets.createUrl", {
      resource: { _tag: "draft-workspace-file", cwd: "/etc", path: "x.png" },
    })
  ).toMatchObject(failure("EnvironmentAuthorizationError"))
  for (const resource of [
    { _tag: "tool-output-image", threadId: chat, itemId: "i", index: 0 },
    { _tag: "github-media", cwd: FOLDER, url: "https://example.com/a.png" },
  ]) {
    expect(await app.ask("assets.createUrl", { resource })).toMatchObject({
      cause: [{ error: { _tag: "AssetPreviewTypeValidationError", resource } }],
    })
  }
  expect(minted()).toHaveLength(count)

  answers.remote_asset = () => {
    throw "This file isn't an image."
  }
  const resource = { _tag: "media-file", threadId: chat, path: "/x.svg" }
  expect(await app.ask("assets.createUrl", { resource })).toMatchObject({
    cause: [{ error: { _tag: "AssetWorkspaceAssetNotFoundError", resource } }],
  })
})
