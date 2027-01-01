import { afterAll, beforeEach, expect, test } from "bun:test"
import { settle } from "@/lib/testing/settle"
import type { SessionEvent } from "@/models/agents/session"
import type {
  Access,
  ChatModel,
  Conversation,
  HtmlPart,
  Prompt,
} from "@/models/chat"
import type { SecretRequest } from "@/models/secret"

type Call = { command: string; args: Record<string, unknown> }

const savedGuide = {
  url: "https://github.com/a/b/pull/7",
  headSha: "abc1234",
  writtenAt: 0,
  model: { agent: "claude", name: "Opus" },
  stops: [
    {
      title: "The cache moves",
      summary: "It's read once.",
      attention: null,
      excerpts: [],
      files: [{ path: "src/cache.ts" }],
      notes: [],
      questions: [],
    },
  ],
  leftOut: [],
}

const savedIssue = {
  tracker: "github",
  host: "github.com",
  place: "a/b",
  key: "7",
  url: "https://github.com/a/b/issues/7",
  title: "The list jumps",
  author: null,
  state: { category: "open", name: "Open", color: null },
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-02T00:00:00Z",
  closedAt: null,
  assignees: [],
  labels: [],
  commentCount: 0,
  priority: null,
  dueAt: null,
}

/** Stands in for the Rust side, the only part that isn't ours to run here. */
const calls: Call[] = []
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
      if (command === "agent_status") {
        return {
          installed: args.provider !== "gemini",
          auth: "signedIn",
        }
      }
      if (/^(save|delete)_(schedule|workflow|workflow_run)$/.test(command)) {
        return null
      }
      if (command === "load_history")
        return { chats: [], projects: [], drafts: [] }
      if (command === "save_secrets") {
        const names = Object.keys(args.secrets as Record<string, string>)
        const where = args.delivery === "secretRef" ? "sr_" : "/s/"
        return Object.fromEntries(names.map((name) => [name, where + name]))
      }
      if (command === "mcp_servers") return { servers: [], agentServersOff: [] }
      if (command === "save_agent_mcp_server") {
        const server = { type: "stdio", command: "db", args: [], env: [] }
        const saved = { name: args.name, isEnabled: true, isSignedIn: false }
        return { servers: [{ ...saved, server }], agentServersOff: [] }
      }
      if (command === "search_messages") {
        const [chatId] = args.chatIds as string[]
        const snippet = [
          { text: "A ", isMatch: false },
          { text: "cookie", isMatch: true },
        ]
        const match = { chatId, turnId: "t", position: 0, snippet }
        return [{ ...match, source: "agent", sentAt: 0, hits: 1 }]
      }
      if (command === "list_worktrees") return []
      if (command === "load_pull_request_guide") {
        return args.url === "https://github.com/a/b/pull/7"
          ? JSON.stringify(savedGuide)
          : null
      }
      if (command === "issue_trackers") {
        return [{ tracker: "github", host: "github.com", login: "me" }]
      }
      if (command === "issue_inbox") {
        const none = { created: [], involved: [], others: [], closed: [] }
        return { ...none, login: "me", notice: null, assigned: [savedIssue] }
      }
      if (command === "issue_places") return [{ id: "a/b", name: "a/b" }]
      if (command === "create_issue") return savedIssue.url
      if (command === "issue_detail") {
        const all = { edit: true, state: true, comment: true }
        return {
          ...savedIssue,
          body: "It jumps.",
          format: "markdown",
          comments: [],
          olderComments: "c1",
          reactions: [],
          events: [],
          linkedPullRequests: [],
          states: [
            savedIssue.state,
            { category: "closed", name: "Closed", color: null },
          ],
          permissions: { ...all, labels: true, assignees: true, react: true },
          hasOneAssignee: false,
          hasPriority: false,
          schedule: { start: false, due: false, estimate: false },
          startAt: null,
          estimateMinutes: null,
          commentsInternally: false,
          attaches: "media",
        }
      }
      if (command === "issue_older_comments") {
        const said = {
          id: "1",
          person: null,
          body: "Same here.",
          at: "2026-01-01T00:00:00Z",
          isInternal: false,
          reactions: [],
        }
        return { comments: [said], olderComments: null }
      }
      if (command === "workspace_branches") {
        return { current: "feat/a", main: "main", names: [] }
      }
      return null
    },
  },
}
const originals = Object.keys(stubs).map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
)
Object.assign(globalThis, stubs)
afterAll(async () => {
  useWorkflowStore.setState({ workflows: [], runs: [] })
  useProjectStore.setState({ projects: [] })
  useChatStore.setState({ chats: {}, saved: {} })
  await settle()
  // What waits to be saved needs the stand-ins.
  await flushHistory()
  for (const [name, original] of originals) {
    if (original) Object.defineProperty(globalThis, name, original)
    else Reflect.deleteProperty(globalThis, name)
  }
})

const { queryClient } = await import("@/lib/query-client")
const { agentModelsKey } = await import("@/hooks/agents/use-agent-models")
const { agentStatusOptions } = await import("@/hooks/agents/use-agent-status")
const { stopEverything } = await import("@/lib/background/runner")
const { flushHistory } = await import("@/lib/chat/history")
const { appendHtml } = await import("@/lib/chat/events")
const { turnSchema } = await import("@/models/history")
const { closeLeftAgents, sendPrompt, startChat, useChatStore } = await import(
  "@/lib/chat/store"
)
// Nothing was running before.
await closeLeftAgents()
const { cancelTasksFrom, startOrchestration, stopWork } = await import(
  "@/lib/orchestration/runner"
)
const { agentTools, runTool } = await import("@/lib/orchestration/tools")
const { answerSecret, patienceOf, requestSecret } = await import(
  "@/lib/orchestration/secrets"
)
const { describeTools } = await import("@/lib/orchestration/server")
const { useProjectStore } = await import("@/lib/projects/store")
const { rotateHook } = await import("@/lib/workflows/hooks")
const { holdWorkflows } = await import("@/lib/workflows/runner")
const { useWorkflowStore } = await import("@/lib/workflows/store")
const { run, useScheduleStore } = await import("@/lib/orchestration/schedules")

startOrchestration()

const claude = {
  id: "claude:opus",
  agent: "claude",
  cliId: "opus",
  name: "Opus",
  isDefault: true,
  note: null,
  defaultEffort: null,
  efforts: [{ id: "high", label: "High", modelId: null }],
} as unknown as ChatModel
const codex = {
  ...claude,
  id: "openai:sol",
  agent: "openai",
  cliId: "sol",
  name: "Sol",
} as ChatModel

const getChat = (id: string) => useChatStore.getState().chats[id]
const received = new Map<number, number>()

/** Reports events as the session of a chat. */
async function report(
  chatId: string,
  ...events: SessionEvent[]
): Promise<void> {
  const opened = calls.findLast(
    ({ command, args }) => command === "open_session" && args.chatId === chatId
  )
  if (!opened) throw new Error("Its agent never started")
  const { id } = opened.args.events as { id: number }
  const index = received.get(id) ?? 0
  received.set(id, index + 1)
  callbacks[id]?.({ message: { seq: index + 1, events }, index })
  await settle()
}

const say = (delta: string): SessionEvent => ({ type: "text", id: "a", delta })
const end = (
  outcome: "completed" | "interrupted" = "completed"
): SessionEvent => ({ type: "turnEnded", outcome, message: null })

function startParent(access: Access = "edits"): string {
  return startChat({
    title: "Parent",
    folder: "/work/app",
    workspace: { kind: "checkout" },
    prompt: {
      id: crypto.randomUUID(),
      text: "Go",
      attachments: [],
      model: claude,
      effort: "high",
      access,
    },
  })
}

type Result = Record<string, unknown> & { taskId: string }
const call = (chatId: string, tool: string, input: unknown = {}) =>
  runTool(chatId, tool, input) as Promise<Result>

let parent = ""

beforeEach(async () => {
  calls.length = 0
  useChatStore.setState({ chats: {}, saved: {} })
  useScheduleStore.setState({ tasks: [], isLoaded: true })
  useWorkflowStore.setState({ workflows: [], runs: [], isLoaded: true })
  holdWorkflows(false)
  for (const [id, models] of [
    ["claude", [claude]],
    ["openai", [codex]],
  ] as const) {
    queryClient.setQueryData(agentStatusOptions(id).queryKey, {
      installed: true,
      auth: "signedIn",
    } as never)
    queryClient.setQueryData(agentModelsKey(id), models)
  }
  queryClient.setQueryData(agentStatusOptions("gemini").queryKey, {
    installed: false,
    auth: "unknown",
  } as never)
  parent = startParent()
  await settle()
})

test("a task runs with another provider and its answer wakes the agent once", async () => {
  const { taskId, status } = await call(parent, "delegate_task", {
    task: "Review the diff",
    title: "Review",
    target: { provider: "openai" },
  })
  await settle()
  expect(status).toBe("running")
  const task = getChat(taskId) as Conversation
  expect(task).toMatchObject({
    title: "Review",
    folder: "/work/app",
    delegation: { parentId: parent, agent: "openai", isPending: true },
  })
  expect(task.turns[0]?.prompt).toMatchObject({
    model: { cliId: "sol" },
    access: "edits",
    sentBy: { kind: "chat", id: parent, title: "Parent" },
  })
  // Tasks only read chats and ask for secrets, so work can't multiply.
  const opened = (id: string) =>
    calls.findLast(
      ({ command, args }) => command === "open_session" && args.chatId === id
    )?.args.tools
  expect(opened(parent)).toBe("all")
  expect(opened(taskId)).toBe("task")

  await report(taskId, say("Two bugs in a.ts"), end())
  // It never interrupts what the agent is doing.
  expect(getChat(parent)?.queue).toMatchObject([
    { watch: { kind: "task", id: taskId, title: "Codex finished" } },
  ])
  await report(parent, end())
  const woken = getChat(parent)?.turns
  expect(woken).toHaveLength(2)
  expect(woken?.[1]?.prompt?.text).toContain("Two bugs in a.ts")
  await report(parent, end())
  expect(getChat(parent)?.turns).toHaveLength(2)
  expect(getChat(taskId)?.delegation?.isPending).toBe(false)
})

test("tasks that end while the agent works are told in one message", async () => {
  const first = await call(parent, "delegate_task", { task: "One" })
  const second = await call(parent, "delegate_task", { task: "Two" })
  await settle()
  await report(first.taskId, say("First answer"), end())
  await report(second.taskId, say("Second answer"), end())
  const queue = getChat(parent)?.queue
  expect(queue).toHaveLength(1)
  expect(queue?.[0]?.text).toContain("First answer")
  expect(queue?.[0]?.text).toContain("Second answer")
})

test("waiting returns the answer in the call and tells it nowhere else", async () => {
  const waiting = call(parent, "delegate_task", { task: "One", mode: "wait" })
  await settle()
  const task = Object.values(useChatStore.getState().chats).find(
    ({ delegation }) => delegation
  )
  await report(task?.id ?? "", say("Quick answer"), end())
  expect(await waiting).toMatchObject({
    status: "completed",
    answer: "Quick answer",
  })
  expect(getChat(parent)?.queue).toEqual([])
})

test("an answer nobody waits for anymore wakes the agent instead", async () => {
  const waiting = call(parent, "delegate_task", { task: "One", mode: "wait" })
  await settle()
  const task = Object.values(useChatStore.getState().chats).find(
    ({ delegation }) => delegation
  )
  // The reply that waited is over, as after a steer.
  await report(parent, end("interrupted"))
  await report(task?.id ?? "", say("Late answer"), end())
  await waiting
  await settle()
  expect(getChat(parent)?.turns.at(-1)?.prompt?.text).toContain("Late answer")
  expect(getChat(task?.id ?? "")?.delegation?.isPending).toBe(false)
})

test("reading a result takes back the message that would tell it", async () => {
  const { taskId } = await call(parent, "delegate_task", { task: "One" })
  await settle()
  await report(taskId, say("Done"), end())
  expect(getChat(parent)?.queue).toHaveLength(1)
  expect(await call(parent, "task_status", { taskId })).toMatchObject({
    answer: "Done",
  })
  expect(getChat(parent)?.queue).toEqual([])
})

test("a request id starts its task once", async () => {
  const input = { task: "One", requestId: "review-1" }
  const first = await call(parent, "delegate_task", input)
  const again = await call(parent, "delegate_task", input)
  expect(again.taskId).toBe(first.taskId)
})

test("a task called off stops, and nobody is woken", async () => {
  const { taskId } = await call(parent, "delegate_task", { task: "One" })
  await settle()
  await call(parent, "task_cancel", { taskId })
  await report(taskId, end("interrupted"))
  expect(await call(parent, "task_status", { taskId })).toMatchObject({
    status: "cancelled",
  })
  expect(getChat(parent)?.queue).toEqual([])
  expect(getChat(parent)?.turns).toHaveLength(1)
  // Only for what the agent didn't do itself.
  expect(getChat(taskId)?.delegation?.canceledAt).toBeUndefined()
})

test("a task with an open card holds its report until the reply after it", async () => {
  const { taskId } = await call(parent, "delegate_task", { task: "Deploy" })
  await settle()
  expect(await askSecret(taskId, 5)).toMatchObject({ status: "waiting" })
  await report(taskId, say("I need the deploy key"), end())
  // Its reply ended, but the card waits for the person.
  expect(await call(parent, "task_status", { taskId })).toMatchObject({
    status: "waiting",
  })
  expect(getChat(parent)?.queue).toEqual([])

  await answerSecret(taskId, secretOf(taskId), { value: "hunter2" })
  await settle()
  expect(getChat(taskId)?.requests).toEqual([])
  expect(getChat(parent)?.queue).toEqual([])
  await report(taskId, say("Deployed"), end())
  expect(getChat(parent)?.queue).toMatchObject([
    { watch: { kind: "task", id: taskId } },
  ])
  expect(getChat(parent)?.queue[0]?.text).toContain("Deployed")
  expect(JSON.stringify(useChatStore.getState())).not.toContain("hunter2")
})

test("stopping a chat stops the tasks it handed out", async () => {
  const { taskId } = await call(parent, "delegate_task", { task: "One" })
  await settle()
  stopWork(parent)
  expect(getChat(taskId)?.delegation?.isCanceled).toBe(true)
  expect(
    calls.filter(({ command }) => command === "interrupt_turn")
  ).toHaveLength(2)
})

test("replacing a message calls off only the tasks handed out from it on", async () => {
  const first = await call(parent, "delegate_task", { task: "One" })
  await settle()
  await report(parent, end())
  sendPrompt(parent, "/work/app", {
    ...(getChat(parent)?.turns[0]?.prompt as Prompt),
    id: "second",
  })
  await settle()
  const second = await call(parent, "delegate_task", { task: "Two" })
  await settle()
  cancelTasksFrom(parent, "second")
  expect(getChat(first.taskId)?.delegation?.isCanceled).toBeFalsy()
  expect(getChat(second.taskId)?.delegation).toMatchObject({
    isCanceled: true,
    isPending: false,
  })
})

test("nobody hands out more access than they have", async () => {
  expect(
    call(parent, "delegate_task", { task: "One", access: "full" })
  ).rejects.toThrow("Only the person can")
  const { taskId } = await call(parent, "delegate_task", {
    task: "One",
    access: "ask",
  })
  expect(getChat(taskId)?.turns[0]?.prompt?.access).toBe("ask")
  // A message to a chat with more access doesn't borrow it.
  const powerful = startParent("full")
  await settle()
  await call(parent, "send_to_chat", { chatId: powerful, text: "Delete it" })
  expect(getChat(powerful)?.queue).toMatchObject([
    { access: "edits", sentBy: { id: parent } },
  ])
})

test("a provider or model that isn't there is an error, not a swap", async () => {
  const delegate = (target: unknown) =>
    call(parent, "delegate_task", { task: "One", target })
  expect(delegate({ provider: "gemini" })).rejects.toThrow("isn't installed")
  expect(delegate({ provider: "openai", model: "nope" })).rejects.toThrow(
    "It has: sol"
  )
  expect(delegate({ effort: "huge" })).rejects.toThrow("It has: high")
  await settle()
  expect(Object.keys(useChatStore.getState().chats)).toEqual([parent])
})

test("a task can't hand out others, nor touch another chat's tasks", async () => {
  const { taskId } = await call(parent, "delegate_task", { task: "One" })
  expect(call(taskId, "delegate_task", { task: "Two" })).rejects.toThrow(
    "handed a task yourself"
  )
  const stranger = startParent()
  expect(call(stranger, "task_cancel", { taskId })).rejects.toThrow(
    "isn't a task you handed out"
  )
})

test("a task can read chats, but not write in them", async () => {
  await report(parent, say("Use blue"))
  const { taskId } = await call(parent, "delegate_task", { task: "One" })
  await settle()
  expect(await call(taskId, "read_chat", { chatId: parent })).toMatchObject({
    items: [{ text: "Go" }, { text: "Use blue" }],
  })
  expect(
    call(taskId, "send_to_chat", { chatId: parent, text: "Hi" })
  ).rejects.toThrow("handed a task yourself")
})

test("an agent finds another chat and reads what was said in it", async () => {
  const other = startParent()
  await settle()
  await report(other, say("A cookie expires"), end())
  useChatStore.setState(({ chats }) => ({
    chats: {
      ...chats,
      [other]: { ...(chats[other] as Conversation), title: "La Sesión" },
    },
  }))

  const byTitle = await call(parent, "search_chats", {
    query: "sesion la",
    limit: 1,
  })
  expect(byTitle.chats).toMatchObject([{ chatId: other }])
  const byText = await call(parent, "search_chats", { query: "cookie" })
  expect(byText.chats).toMatchObject([
    { chatId: other, turn: 0, snippet: "A cookie" },
  ])
  // Only the link or the number of a pull request names its chat.
  useChatStore.setState(({ chats }) => ({
    chats: {
      ...chats,
      [other]: {
        ...(chats[other] as Conversation),
        pullRequests: [{ url: "https://github.com/a/b/pull/12" }],
      } as Conversation,
    },
  }))
  const named = async (query: string) =>
    (await call(parent, "search_chats", { query, limit: 1 })).chats
  expect(await named("b#12")).toEqual([
    expect.not.objectContaining({ turn: 0 }),
  ])
  expect(await named("#2")).toMatchObject([{ turn: 0 }])
  expect(await named("github")).toMatchObject([{ turn: 0 }])
  // The chat that asks is never one of those it finds.
  const search = calls.findLast(({ command }) => command === "search_messages")
  expect(search?.args.chatIds).toEqual([other])

  expect(
    await call(parent, "read_chat", { chatId: other, turn: 0 })
  ).toMatchObject({
    title: "La Sesión",
    items: [
      { item: "0.0", type: "message", from: "person", text: "Go" },
      { item: "0.1", type: "answer", from: "Opus", text: "A cookie expires" },
    ],
  })
  expect(call(parent, "read_chat", { chatId: "gone" })).rejects.toThrow(
    "no chat with that id"
  )
})

test("a guest's message reads no other chat, not even through a task", async () => {
  const other = startParent()
  const { taskId } = await call(parent, "delegate_task", { task: "One" })
  await settle()
  useChatStore.setState(({ chats }) => {
    const chat = chats[parent] as Conversation
    const turns = chat.turns.map((turn) => ({
      ...turn,
      prompt: turn.prompt && {
        ...turn.prompt,
        guest: { name: "Ana", shareId: "s" },
      },
    }))
    return { chats: { ...chats, [parent]: { ...chat, turns } } }
  })
  for (const from of [parent, taskId]) {
    for (const [tool, input] of [
      ["read_chat", { chatId: other }],
      ["search_chats", { query: "go" }],
      ["list_chats", {}],
      ...(from === parent
        ? ([["wait_for_chat", { chatId: other }]] as const)
        : []),
    ] as const) {
      await expect(call(from, tool, input)).rejects.toThrow("guest")
    }
  }
  // Going on with that work, or the person writing after it, opens nothing.
  const say = (id: string, text: string) =>
    useChatStore.setState(({ chats }) => {
      const chat = chats[id] as Conversation
      const last = chat.turns.at(-1) as Conversation["turns"][number]
      const prompt = { ...(last.prompt as Prompt), text, guest: undefined }
      const turns = [...chat.turns, { ...last, id: text, prompt }]
      return { chats: { ...chats, [id]: { ...chat, turns } } }
    })
  say(parent, "Resume work from where you left off.")
  await expect(call(parent, "read_chat", { chatId: other })).rejects.toThrow(
    "guest"
  )
  say(parent, "Thanks")
  await call(parent, "read_chat", { chatId: other })
  await expect(call(taskId, "read_chat", { chatId: other })).rejects.toThrow(
    "guest"
  )
  expect(await call(parent, "read_chat", { chatId: parent })).toMatchObject({
    items: [{ from: "guest (Ana)" }, {}, { text: "Thanks" }],
  })
})

test("new chats are the person's own", async () => {
  const { chats } = (await call(parent, "create_chats", {
    chats: [
      { prompt: "Fix the header", workspace: "checkout" },
      {
        prompt: "Fix the footer",
        workspace: "checkout",
        target: { provider: "openai" },
      },
    ],
  })) as unknown as { chats: { chatId: string; provider: string }[] }
  expect(chats.map(({ provider }) => provider)).toEqual(["claude", "openai"])
  for (const { chatId } of chats) {
    expect(getChat(chatId)?.delegation).toBeUndefined()
    expect(getChat(chatId)?.turns[0]?.prompt?.sentBy?.id).toBe(parent)
    // Or they could go on starting others forever.
    expect(
      call(chatId, "create_chats", { chats: [{ prompt: "More" }] })
    ).rejects.toThrow("Only the person")
  }
})

test("one bad chat among several starts none", async () => {
  expect(
    call(parent, "create_chats", {
      chats: [{ prompt: "Fine" }, { prompt: "Bad", project: "nowhere" }],
    })
  ).rejects.toThrow("no project")
  await settle()
  expect(Object.keys(useChatStore.getState().chats)).toEqual([parent])
})

test("a schedule is saved, changed in part, run and deleted", async () => {
  const { scheduleId } = await call(parent, "schedule_task", {
    title: "Morning review",
    prompt: "Check the pull requests",
    schedule: { type: "daily", time: "09:00" },
  })
  const changed = await call(parent, "schedule_task", {
    scheduleId,
    title: "Review",
  })
  expect(changed).toMatchObject({
    title: "Review",
    prompt: "Check the pull requests",
    runs: "Every day at 09:00",
    access: "edits",
  })
  const chatId = await run(scheduleId as string)
  expect(getChat(chatId ?? "")?.turns[0]?.prompt).toMatchObject({
    text: "Check the pull requests",
    sentBy: { kind: "schedule", id: scheduleId },
  })
  // The last run is still going, so another one waits its turn.
  expect(run(scheduleId as string)).rejects.toThrow("skipped")
  await settle()
  await call(parent, "delete_scheduled_task", { scheduleId })
  expect(useScheduleStore.getState().tasks).toEqual([])
})

test("a schedule whose chat is gone pauses instead of failing forever", async () => {
  const { scheduleId } = await call(parent, "schedule_task", {
    title: "Check",
    prompt: "Check it",
    schedule: { type: "interval", everySeconds: 60 },
    runsIn: "thisChat",
  })
  useChatStore.setState({ chats: {} })
  expect(run(scheduleId as string)).rejects.toThrow("paused")
  await settle()
  const [task] = useScheduleStore.getState().tasks
  expect(task?.isEnabled).toBe(false)
  expect(task?.nextRunAt).toBeUndefined()
})

test("every tool is described, and only the ones that read say so", () => {
  expect(describeTools()).toHaveLength(agentTools.length)
  expect(
    agentTools.filter(({ isReadOnly }) => isReadOnly).map(({ name }) => name)
  ).toEqual([
    "html_preview",
    "html_render",
    "orchestrator_capabilities",
    "list_computers",
    "task_status",
    "list_chats",
    "search_chats",
    "read_chat",
    "wait_for_chat",
    "list_scheduled_tasks",
    "request_secret",
    "list_mcp_servers",
    "read_pull_request_guide",
    "list_issues",
    "read_issue",
    "workflow_script_api",
    "check_workflow_script",
    "list_workflows",
    "read_workflow_run",
    "device_list",
    "device_snapshot",
    "device_screenshot",
    "ci_logs",
    "preview_status",
    "preview_snapshot",
    "preview_wait_for",
  ])
  for (const { inputSchema } of describeTools()) {
    expect(inputSchema).toMatchObject({ type: "object" })
  }
})

test("a review guide is read by its pull request's link", async () => {
  const read = await call(parent, "read_pull_request_guide", {
    url: "https://github.com/A/b/pull/7/files",
  })
  expect(read).toMatchObject({
    url: "https://github.com/A/b/pull/7",
    run: null,
    guide: {
      headSha: "abc1234",
      // The host couldn't be asked, so it isn't known.
      isCurrent: null,
      model: "Opus",
      stops: [{ title: "The cache moves" }],
    },
  })
})

test("guide tools need a pull request's link when the chat has none", async () => {
  await expect(call(parent, "read_pull_request_guide", {})).rejects.toThrow(
    "no pull request"
  )
  await expect(
    call(parent, "write_pull_request_guides", { urls: ["not a link"] })
  ).rejects.toThrow("isn't a pull request")
})

test("an issue is found, linked and read without its link after that", async () => {
  const listed = await call(parent, "list_issues", { query: "jumps" })
  expect(listed).toMatchObject({ total: 1, issues: [{ key: "#7" }] })
  await expect(call(parent, "read_issue", {})).rejects.toThrow("no issue")
  await call(parent, "link_issue", { url: `${savedIssue.url}#issuecomment-1` })
  expect(getChat(parent)?.issues).toEqual([savedIssue.url])
  expect(await call(parent, "read_issue", {})).toMatchObject({
    title: "The list jumps",
    body: "It jumps.",
    states: ["Open", "Closed"],
    olderComments: "c1",
  })
  expect(await call(parent, "read_issue", { olderComments: "c1" })).toEqual(
    expect.objectContaining({
      olderComments: null,
      comments: [expect.objectContaining({ body: "Same here." })],
    })
  )
  await call(parent, "unlink_issue", { url: savedIssue.url })
  expect(getChat(parent)?.issues).toEqual([])
})

test("issue tools refuse trackers, places and states that aren't there", async () => {
  const create = (input: Record<string, unknown>) =>
    call(parent, "create_issue", { title: "New", place: "a/b", ...input })
  await expect(create({ tracker: "clickup" })).rejects.toThrow(
    "isn't connected"
  )
  await expect(create({ tracker: "github", place: "x" })).rejects.toThrow(
    "No repository"
  )
  await expect(
    create({ tracker: "github", dueAt: "2026-05-04" })
  ).rejects.toThrow("can't set a due date on GitHub")
  await expect(
    call(parent, "set_issue_state", { url: savedIssue.url, state: "Later" })
  ).rejects.toThrow("Open, Closed")
  const sent = calls.map(({ command }) => command)
  expect(sent).not.toContain("create_issue")
  expect(sent).not.toContain("issue_edit")
  expect(await create({ tracker: "github" })).toMatchObject({
    url: savedIssue.url,
  })
  expect(getChat(parent)?.issues).toEqual([savedIssue.url])
})

test("HTML tools require one source and an active reply", async () => {
  await expect(call(parent, "html_preview", {})).rejects.toThrow("exactly one")
  await expect(
    call(parent, "html_render", {
      html: "<p>Example</p>",
      path: "example.html",
      title: "Example",
    })
  ).rejects.toThrow("exactly one")
  await report(parent, end())
  await expect(
    call(parent, "html_render", { html: "<p>Example</p>", title: "Example" })
  ).rejects.toThrow("no active reply")
})

test("an inline page survives history validation and stays with its requesting turn", () => {
  const chat = getChat(parent)
  const turn = chat?.turns.at(-1)
  if (!chat || !turn) throw new Error("Expected a running reply")
  const page: HtmlPart = {
    id: "page",
    type: "html",
    title: "Example",
    html: "<p>Example</p>",
    text: "Example",
    startedAt: 10,
    endedAt: 10,
    height: 75,
  }
  expect(appendHtml(chat, "old-turn", page)).toBe(chat)
  const published = appendHtml(chat, turn.id, page).turns.at(-1)
  expect(turnSchema.parse(JSON.parse(JSON.stringify(published))).parts).toEqual(
    [page]
  )
})

async function startBusyPair(): Promise<string> {
  const { taskId } = await call(parent, "delegate_task", {
    task: "Review the diff",
    target: { provider: "openai" },
  })
  await settle()
  return taskId
}

test("stopping everything calls tasks off without waking their agent", async () => {
  const taskId = await startBusyPair()
  stopEverything(false)
  await settle()
  expect(getChat(parent)).toMatchObject({
    turns: [{ status: "interrupted" }],
    queue: [],
  })
  expect(getChat(taskId)).toMatchObject({
    turns: [{ status: "interrupted" }],
    delegation: { isCanceled: true, isPending: false },
  })
})

// Last, since nothing is told anymore once rcode quits.
test("quitting leaves tasks to be told at the next launch", async () => {
  const taskId = await startBusyPair()
  stopEverything(true)
  await settle()
  expect(getChat(parent)).toMatchObject({
    turns: [{ status: "interrupted" }],
    queue: [],
  })
  expect(getChat(taskId)?.delegation?.isPending).toBe(true)
})

const reviewStep = {
  kind: "agent",
  id: "review",
  title: "Review",
  prompt: "Review {{input}}",
}
const approvalStep = { kind: "approval", id: "ok", title: "Ship it?" }
const shipStep = { kind: "script", id: "ship", title: "Ship", script: "Ship" }

/** Gives the parent's folder a project with a script. */
function addProject(): void {
  useProjectStore.setState({
    projects: [
      {
        id: "app",
        name: "App",
        icon: { type: "symbol", name: "folder" },
        folders: ["/work/app"],
        createdAt: 0,
        scripts: [
          { id: "s1", name: "Ship", command: "make", runsInWorktrees: false },
        ],
      } as never,
    ],
  })
}

test("a workflow is saved with the agent's own model and access", async () => {
  const saved = await call(parent, "save_workflow", {
    title: "Release",
    steps: [reviewStep, approvalStep],
    triggers: [
      { type: "schedule", schedule: { type: "interval", everySeconds: 3600 } },
    ],
  })
  expect(saved).toMatchObject({ enabled: true, needsInput: true })
  const [workflow] = useWorkflowStore.getState().workflows
  expect(workflow?.folder).toBe("/work/app")
  expect(workflow?.steps[0]).toMatchObject({
    model: { cliId: "opus" },
    access: "edits",
    retries: 0,
  })
  const [trigger] = workflow?.triggers ?? []
  expect(trigger?.type === "schedule" && trigger.nextRunAt).toBeGreaterThan(
    Date.now()
  )
  // Only the title changes.
  await call(parent, "save_workflow", {
    workflowId: workflow?.id,
    title: "Ship",
  })
  expect(useWorkflowStore.getState().workflows).toEqual([
    { ...workflow, title: "Ship" },
  ] as never)
})

test("a webhook keeps its address when the workflow changes, and no agent sees it", async () => {
  const hook = {
    type: "webhook",
    name: "deploy",
    key: "{{body.id}}",
    filters: [{ path: "headers.x-github-event", op: "equals", value: "push" }],
  }
  const saved = await call(parent, "save_workflow", {
    title: "Deploy",
    steps: [reviewStep],
    triggers: [hook],
  })
  const [workflow] = useWorkflowStore.getState().workflows
  const [trigger] = workflow?.triggers ?? []
  if (trigger?.type !== "webhook") throw new Error("No webhook was saved")
  expect(trigger.token).toMatch(/^[0-9a-f]{64}$/)
  expect(saved.startsOn).toEqual(["Webhook “deploy”"])
  // Changing its triggers keeps the token of the hook with the same name.
  const changed = await call(parent, "save_workflow", {
    workflowId: workflow?.id,
    triggers: [hook, { ...hook, name: "other" }],
  })
  const after = useWorkflowStore.getState().workflows[0]?.triggers ?? []
  expect(after[0]).toMatchObject({ name: "deploy", token: trigger.token })
  expect(after[1]).toMatchObject({ name: "other" })
  expect(after[1]?.type === "webhook" && after[1].token).not.toBe(trigger.token)
  const listed = await call(parent, "list_workflows")
  for (const answer of [saved, changed, listed]) {
    const text = JSON.stringify(answer)
    for (const one of after) {
      if (one.type === "webhook") expect(text).not.toContain(one.token)
    }
    expect(text).not.toContain("/api/hooks/")
  }
  expect(JSON.stringify(listed)).toContain("workflow's page")
  // Two of one name, or a key that reads something else, aren't saved.
  for (const triggers of [
    [hook, hook],
    [{ ...hook, key: "{{steps.a}}" }],
    [{ ...hook, filters: [{ path: "cookies.a", op: "exists" }] }],
  ]) {
    await expect(
      call(parent, "save_workflow", { workflowId: workflow?.id, triggers })
    ).rejects.toThrow()
  }
})

test("an address changed while an agent saves the workflow stays changed", async () => {
  addProject()
  const hook = { type: "webhook", name: "deploy" }
  await call(parent, "save_workflow", {
    title: "Deploy",
    steps: [reviewStep],
    triggers: [hook],
    workspace: "worktree",
  })
  const tokenNow = () => {
    const [trigger] = useWorkflowStore.getState().workflows[0]?.triggers ?? []
    return trigger?.type === "webhook" ? trigger.token : undefined
  }
  const workflowId = useWorkflowStore.getState().workflows[0]?.id ?? ""
  const first = tokenNow()
  const saving = call(parent, "save_workflow", { workflowId, triggers: [hook] })
  await rotateHook(workflowId, "deploy")
  const rotated = tokenNow()
  expect(rotated).not.toBe(first)
  await saving
  expect(tokenNow()).toBe(rotated)
})

test("a workflow gives nobody more access than they have", async () => {
  addProject()
  const save = (chat: string, steps: unknown[]) =>
    call(chat, "save_workflow", { title: "Release", steps })
  await expect(
    save(parent, [{ ...reviewStep, access: "full" }])
  ).rejects.toThrow()
  await expect(save(parent, [shipStep])).rejects.toThrow("needs an approval")
  await expect(
    save(parent, [approvalStep, reviewStep, shipStep])
  ).rejects.toThrow("right before it")
  // One approval isn't for every new try.
  await expect(
    save(parent, [approvalStep, { ...shipStep, retries: 1 }])
  ).rejects.toThrow("can't have retries")
  expect(useWorkflowStore.getState().workflows).toEqual([])
  await save(parent, [approvalStep, shipStep])
  const full = startParent("full")
  await save(full, [shipStep])
  const [, unattended] = useWorkflowStore.getState().workflows
  // Nor by running one that someone with more access saved.
  await expect(
    call(parent, "run_workflow", { workflowId: unattended?.id })
  ).rejects.toThrow("needs an approval")
  // Nor by turning its triggers back on.
  await call(full, "save_workflow", {
    workflowId: unattended?.id,
    enabled: false,
  })
  await expect(
    call(parent, "save_workflow", {
      workflowId: unattended?.id,
      enabled: true,
    })
  ).rejects.toThrow("needs an approval")
})

test("a workflow with steps that can't work isn't saved", async () => {
  addProject()
  const save = (input: object) =>
    call(parent, "save_workflow", { title: "Release", ...input })
  await expect(
    save({ steps: [approvalStep, { ...shipStep, script: "Nope" }] })
  ).rejects.toThrow("It has: Ship")
  await expect(
    save({ steps: [{ ...approvalStep, message: "{{steps.gone}}" }] })
  ).rejects.toThrow("no step before it")
  await expect(save({})).rejects.toThrow("needs a title and steps")
  await expect(
    save({
      steps: [approvalStep],
      triggers: [
        {
          type: "schedule",
          schedule: { type: "once", at: "2020-01-01T10:00:00Z" },
        },
      ],
    })
  ).rejects.toThrow("passed")
})

test("an agent starts and reads a run, but can't approve it", async () => {
  await call(parent, "save_workflow", {
    title: "Release",
    steps: [approvalStep, { ...reviewStep, prompt: "Review" }],
  })
  const [workflow] = useWorkflowStore.getState().workflows
  const start = () =>
    call(parent, "run_workflow", { workflowId: workflow?.id, requestId: "a" })
  const { runId } = await start()
  expect((await start()).runId).toBe(runId)
  await settle()
  expect(await call(parent, "read_workflow_run", { runId })).toMatchObject({
    status: "running",
    step: "ok",
    steps: [{ status: "waiting" }, { status: "pending" }],
  })
  expect(agentTools.map(({ name }) => name).join()).not.toMatch(
    /approve|resume|answer/
  )
  await call(parent, "cancel_workflow_run", { runId })
  expect(useWorkflowStore.getState().runs[0]?.status).toBe("cancelled")
})

test("the agent of a workflow's step can't start or change workflows", async () => {
  await call(parent, "save_workflow", {
    title: "Review",
    steps: [{ ...reviewStep, prompt: "Review" }],
  })
  const [workflow] = useWorkflowStore.getState().workflows
  await call(parent, "run_workflow", { workflowId: workflow?.id })
  await settle()
  const chatId = useWorkflowStore.getState().runs[0]?.states[0]?.chatId ?? ""
  expect(getChat(chatId)?.turns).toHaveLength(1)
  for (const [tool, input] of [
    ["run_workflow", { workflowId: workflow?.id }],
    ["delete_workflow", { workflowId: workflow?.id }],
    ["save_workflow", { title: "More", steps: [approvalStep] }],
    ["create_chats", { chats: [{ prompt: "Go" }] }],
    ["write_pull_request_guides", { urls: ["https://github.com/a/b/pull/7"] }],
    ["comment_on_issue", { url: savedIssue.url, body: "Hi" }],
    [
      "schedule_task",
      {
        title: "Again",
        prompt: "Run it",
        schedule: { type: "interval", everySeconds: 3600 },
      },
    ],
  ] as const) {
    await expect(call(chatId, tool, input)).rejects.toThrow("Only the person")
  }
  // Nor once its run is over, in a turn its CLI starts by itself.
  await report(chatId, say("Done"), end())
  useWorkflowStore.setState({ runs: [] })
  await report(chatId, { type: "turnStarted" })
  await expect(
    call(chatId, "run_workflow", { workflowId: workflow?.id })
  ).rejects.toThrow("Only the person")
})

test("turning a workflow off changes nothing else without the access for it", async () => {
  const full = startParent("full")
  await call(full, "save_workflow", {
    title: "Deploy",
    steps: [{ ...reviewStep, access: "full" }],
  })
  const [workflow] = useWorkflowStore.getState().workflows
  const change = (input: object) =>
    call(parent, "save_workflow", { workflowId: workflow?.id, ...input })
  await expect(
    change({ enabled: false, title: "Tidy", triggers: [] })
  ).rejects.toThrow()
  await change({ enabled: false })
  expect(useWorkflowStore.getState().workflows).toEqual([
    { ...workflow, isEnabled: false },
  ] as never)
})

const secretOf = (chatId: string): SecretRequest => {
  const request = getChat(chatId)?.requests[0]
  if (request?.type !== "secret") throw new Error("There is no card")
  return request
}
const askSecret = (chatId: string, patience: number, signal?: AbortSignal) =>
  requestSecret(
    chatId,
    {
      turnId: getChat(chatId)?.turns.at(-1)?.id ?? "",
      label: "GitHub token",
      reason: "To push",
      fields: [{ name: "value", label: "GitHub token" }],
      isSingle: true,
    },
    patience,
    signal
  )

test("a secret reaches the agent as a file and never the chat", async () => {
  const asked = call(parent, "request_secret", {
    label: "Registry",
    reason: "To publish",
    url: "https://npmjs.com/tokens",
    fields: [
      { name: "email", label: "Email", secret: false },
      { name: "token", label: "Token" },
    ],
  })
  await settle()
  const request = secretOf(parent)
  expect(request.fields).toMatchObject([
    { name: "email", isVisible: true },
    { name: "token", isVisible: false },
  ])
  await answerSecret(parent, request, { email: "a@b.c", token: "hunter2" })
  const result = await asked
  expect(result).toMatchObject({
    status: "saved",
    files: { email: "/s/email", token: "/s/token" },
  })
  expect(getChat(parent)?.requests).toEqual([])
  expect(getChat(parent)?.turns[0]?.parts).toMatchObject([
    { type: "notice", text: "Registry · Saved privately" },
  ])
  const kept = JSON.stringify([result, useChatStore.getState()])
  expect(kept).not.toContain("hunter2")
  // Only the command that writes the file gets it.
  const sent = calls.filter((call) => JSON.stringify(call).includes("hunter2"))
  expect(sent.map(({ command }) => command)).toEqual(["save_secrets"])
})

test("a card nobody answered in time stays, and wakes the agent", async () => {
  expect(await askSecret(parent, 5)).toMatchObject({ status: "waiting" })
  await report(parent, end())
  const request = secretOf(parent)
  // The agent's session closes when it's idle.
  await report(parent, { type: "closed" })
  expect(getChat(parent)?.requests).toEqual([request])

  await answerSecret(parent, request, { value: "hunter2" })
  const chat = getChat(parent)
  expect(chat?.requests).toEqual([])
  expect(chat?.turns).toHaveLength(2)
  expect(chat?.turns[1]?.prompt).toMatchObject({
    watch: { kind: "secret", subject: "GitHub token" },
  })
  expect(chat?.turns[1]?.prompt?.text).toContain('"file": "/s/value"')
  expect(JSON.stringify(chat)).not.toContain("hunter2")
})

test("declining is told without saving anything", async () => {
  const asked = askSecret(parent, 1000)
  await answerSecret(parent, secretOf(parent))
  expect(await asked).toMatchObject({ status: "declined" })
  expect(calls.some(({ command }) => command === "save_secrets")).toBe(false)
})

test("a stopped reply takes its card along", async () => {
  const asked = askSecret(parent, 1000)
  const request = secretOf(parent)
  await report(parent, end("interrupted"))
  expect(await asked).toMatchObject({ status: "cancelled" })
  expect(getChat(parent)?.requests).toEqual([])
  await expect(answerSecret(parent, request, { value: "x" })).rejects.toThrow(
    "was stopped"
  )
})

test("the same call sent again keeps one card", async () => {
  void askSecret(parent, 5)
  const again = askSecret(parent, 1000)
  expect(getChat(parent)?.requests).toHaveLength(1)
  await answerSecret(parent, secretOf(parent), { value: "x" })
  expect(await again).toMatchObject({ status: "saved", file: "/s/value" })
})

test("a secret's page can only be a web address", async () => {
  const input = { label: "Key", reason: "To deploy", url: "file:///etc/hosts" }
  await expect(call(parent, "request_secret", input)).rejects.toThrow()
})

test("a call waits as long as its CLI lets it, and an hour at most", () => {
  const minutes = (count: number) => count * 60 * 1000
  expect(patienceOf("claude")).toBe(minutes(10))
  expect(patienceOf("openai", minutes(30))).toBe(minutes(30))
  expect(patienceOf("claude", minutes(90))).toBe(minutes(60))
  // ACP CLIs give up after a minute, whatever the agent asked for.
  for (const agent of ["grok", "gemini", "antigravity"] as const) {
    expect(patienceOf(agent, minutes(30))).toBe(45_000)
  }
})

test("a call its agent stopped waiting for leaves the card to wake it", async () => {
  const controller = new AbortController()
  const asked = askSecret(parent, 60_000, controller.signal)
  controller.abort()
  expect(await asked).toMatchObject({ status: "waiting" })
  const request = secretOf(parent)
  await report(parent, end())
  await answerSecret(parent, request, { value: "hunter2" })
  expect(getChat(parent)?.turns[1]?.prompt?.watch).toMatchObject({
    kind: "secret",
  })
})

test("an answer to a call whose reply ended wakes the agent", async () => {
  // The CLI gave up on its call, and nobody told rcode yet.
  const asked = askSecret(parent, 60_000)
  const request = secretOf(parent)
  await report(parent, end())
  await answerSecret(parent, request, { value: "hunter2" })
  expect(await asked).toMatchObject({ status: "waiting" })
  expect(getChat(parent)?.turns[1]?.prompt?.watch).toMatchObject({
    kind: "secret",
  })
})

test("a call that was given up before it's asked only leaves the card", async () => {
  const gone = AbortSignal.abort()
  expect(await askSecret(parent, 60_000, gone)).toMatchObject({
    status: "waiting",
  })
  expect(secretOf(parent).label).toBe("GitHub token")
})

test("a secretRef stays in Rust, for the chat that asked", async () => {
  const asked = call(parent, "request_secret", {
    label: "Linear key",
    reason: "For the Linear MCP server",
    delivery: "secretRef",
  })
  await settle()
  await answerSecret(parent, secretOf(parent), { value: "hunter2" })
  expect(await asked).toMatchObject({ status: "saved", secretRef: "sr_value" })
  const saved = calls.find(({ command }) => command === "save_secrets")
  expect(saved?.args).toMatchObject({
    delivery: "secretRef",
    owner: { chatId: parent },
  })
})

test("a key read from 1Password never passes through the page", async () => {
  const asked = askSecret(parent, 1000)
  const reference = "op://Private/GitHub/token"
  await answerSecret(parent, secretOf(parent), {
    value: { reference, account: "work" },
  })
  expect(await asked).toMatchObject({ status: "saved", file: "/s/value" })
  const saved = calls.find(({ command }) => command === "save_secrets")
  expect(saved?.args).toMatchObject({
    secrets: { value: { reference, account: "work" } },
  })
})

test("a secret pasted in the chat is saved with no card", async () => {
  const result = await call(parent, "request_secret", {
    label: "Token",
    reason: "To deploy",
    value: "hunter2",
  })
  expect(result).toMatchObject({ status: "saved", file: "/s/value" })
  expect(getChat(parent)?.requests).toEqual([])
})

test("only files take several values or a pasted one", async () => {
  const card = { label: "Key", reason: "To deploy", delivery: "secretRef" }
  const fields = [{ name: "a", label: "A" }]
  for (const input of [
    { ...card, fields },
    { ...card, value: "x" },
    { label: "Key", reason: "To deploy", fields, value: "x" },
  ]) {
    await expect(call(parent, "request_secret", input)).rejects.toThrow()
  }
  expect(getChat(parent)?.requests).toEqual([])
})

test("only Full access the person asked for changes MCP servers", async () => {
  const server = {
    command: "linear-mcp",
    env: { LINEAR_KEY: { secretRef: "sr_x", prefix: "Bearer " } },
  }
  await expect(
    call(parent, "update_mcp_server", { name: "linear", server })
  ).rejects.toThrow("Full access")
  const full = startParent("full")
  await settle()
  const result = await call(full, "update_mcp_server", {
    name: "linear",
    server,
  })
  expect(result).toMatchObject({ servers: { linear: { command: "db" } } })
  const saved = calls.find(({ command }) => command === "save_agent_mcp_server")
  expect(saved?.args).toMatchObject({
    isNew: true,
    owner: { chatId: full },
    server: {
      type: "stdio",
      env: [
        {
          name: "LINEAR_KEY",
          value: "",
          isSecret: true,
          secretRef: { secretRef: "sr_x", prefix: "Bearer " },
        },
      ],
    },
  })
})

test("a task can ask for a secret, but not control rcode", async () => {
  const { taskId } = await call(parent, "delegate_task", { task: "Deploy" })
  await settle()
  expect(call(taskId, "list_computers")).rejects.toThrow(
    "handed a task yourself"
  )
  const asked = call(taskId, "request_secret", {
    label: "Deploy key",
    reason: "To deploy",
  })
  await settle()
  expect(secretOf(taskId).label).toBe("Deploy key")
  await answerSecret(taskId, secretOf(taskId), { value: "hunter2" })
  expect(await asked).toMatchObject({ status: "saved", file: "/s/value" })
})

test("stopping a task closes its secret card", async () => {
  const { taskId } = await call(parent, "delegate_task", { task: "Deploy" })
  await settle()
  expect(await askSecret(taskId, 5)).toMatchObject({ status: "waiting" })
  await report(taskId, end())
  await call(parent, "task_cancel", { taskId })
  expect(getChat(taskId)?.requests).toEqual([])
  expect(getChat(parent)?.queue).toEqual([])
})

test("agents can read, check, save and run a TypeScript workflow at their own access", async () => {
  const source =
    'export default defineWorkflow(async (wf) => { return await wf.agent("check", { prompt: "Test", access: "full" }) })'
  expect(
    (await call(parent, "workflow_script_api", {})).declarations
  ).toContain("WorkflowAPI")
  const checked = await call(parent, "check_workflow_script", { source })
  expect(checked.valid).toBe(true)
  await expect(
    call(parent, "check_workflow_script", {
      source: source.replace('"full"', "12"),
    })
  ).rejects.toThrow("Line 1")
  await expect(
    call(parent, "save_workflow", {
      title: "Script",
      source,
      steps: [approvalStep],
    })
  ).rejects.toThrow("either source or steps")
  const saved = await call(startParent("full"), "save_workflow", {
    title: "Script",
    source,
  })
  expect(saved).toMatchObject({ source, access: "full" })
  const run = await call(parent, "run_workflow", {
    workflowId: saved.workflowId,
  })
  // Compiling and starting the interpreter can take a while.
  const read = () => call(parent, "read_workflow_run", { runId: run.runId })
  for (let tries = 0; (await read()).status === "running" && tries < 150; ) {
    tries += 1
    await settle()
  }
  expect(await read()).toMatchObject({
    status: "paused",
    steps: [],
  })
  expect(useWorkflowStore.getState().runs[0]?.script?.error).toContain(
    "can't give"
  )
})
