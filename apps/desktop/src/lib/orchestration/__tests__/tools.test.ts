import { afterAll, beforeEach, expect, test } from "bun:test"

import type { SessionEvent } from "@/models/agents/session"
import type {
  Access,
  ChatModel,
  Conversation,
  HtmlPart,
  Prompt,
} from "@/models/chat"

type Call = { command: string; args: Record<string, unknown> }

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
      if (command === "save_schedule" || command === "delete_schedule") {
        return null
      }
      if (command === "load_history")
        return { chats: [], projects: [], drafts: [] }
      if (command === "context_for_folder") return null
      if (command === "list_worktrees") return []
      if (command === "workspace_branches") {
        return { current: "feat/a", main: "main", names: [] }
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

const { queryClient } = await import("@/lib/query-client")
const { agentModelsKey } = await import("@/hooks/agents/use-agent-models")
const { agentStatusOptions } = await import("@/hooks/agents/use-agent-status")
const { stopEverything } = await import("@/lib/background/runner")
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
const { describeTools } = await import("@/lib/orchestration/server")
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

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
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
  // Tasks get none of the tools, so work can't multiply.
  const opened = (id: string) =>
    calls.findLast(
      ({ command, args }) => command === "open_session" && args.chatId === id
    )?.args.tools
  expect(opened(parent)).toBe(true)
  expect(opened(taskId)).toBe(false)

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

test("a task can't use the tools, nor touch another chat's tasks", async () => {
  const { taskId } = await call(parent, "delegate_task", { task: "One" })
  expect(call(taskId, "delegate_task", { task: "Two" })).rejects.toThrow(
    "handed a task yourself"
  )
  const stranger = startParent()
  expect(call(stranger, "task_cancel", { taskId })).rejects.toThrow(
    "isn't a task you handed out"
  )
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
    "read_chat",
    "wait_for_chat",
    "list_scheduled_tasks",
  ])
  for (const { inputSchema } of describeTools()) {
    expect(inputSchema).toMatchObject({ type: "object" })
  }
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
