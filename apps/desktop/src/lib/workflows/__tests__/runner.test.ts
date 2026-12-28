import { afterAll, beforeAll, expect, setSystemTime, test } from "bun:test"

import type { SessionEvent } from "@/models/agents/session"
import type { ChatModel } from "@/models/chat"
import type { Workflow, WorkflowRun, WorkflowStep } from "@/models/workflow"

type Call = { command: string; args: Record<string, unknown> }

/** Stands in for the Rust side, and keeps what a restart would find. */
const calls: Call[] = []
const callbacks: ((message: unknown) => void)[] = []
const focus: (() => void)[] = []
const disk = {
  workflows: new Map<string, Workflow>(),
  runs: new Map<string, WorkflowRun>(),
}
let isDiskFull = false
let script: () => unknown = () => ({
  output: "built",
  success: true,
  timedOut: false,
})
let pullRequests: unknown[] = []

const claude = {
  id: "claude:opus",
  agent: "claude",
  cliId: "opus",
  name: "Opus",
  isDefault: true,
  note: null,
  defaultEffort: null,
  efforts: [],
} as unknown as ChatModel

const review: WorkflowStep = {
  id: "review",
  title: "Review",
  kind: "agent",
  prompt: "Review {{input}}",
  model: claude,
  access: "edits",
  retries: 0,
}
const build: WorkflowStep = {
  id: "build",
  title: "Build",
  kind: "script",
  projectId: "p",
  scriptId: "s",
  retries: 0,
}
const approve: WorkflowStep = { id: "ok", title: "Go on?", kind: "approval" }
const fix: WorkflowStep = {
  ...review,
  id: "fix",
  title: "Fix",
  prompt: "Fix this: {{steps.review}} ({{steps.ok}})",
}

function workflow(id: string, change: Partial<Workflow> = {}): Workflow {
  return {
    id,
    title: id,
    steps: [review],
    triggers: [],
    folder: "/work/app",
    workspace: "checkout",
    isEnabled: true,
    createdAt: 0,
    ...change,
  }
}

/** A run that was cut off in the middle of its first step. */
function cutOff(
  id: string,
  step: WorkflowStep,
  state: Partial<WorkflowRun["states"][number]> = {}
): WorkflowRun {
  disk.workflows.set(id, workflow(id, { steps: [step] }))
  const run: WorkflowRun = {
    id,
    workflowId: id,
    key: id,
    title: id,
    origin: "person",
    input: "the diff",
    steps: [step],
    states: [{ status: "running", attempts: 1, startedAt: 1, ...state }],
    folder: "/work/app",
    workspace: "checkout",
    status: "running",
    startedAt: 1,
    updatedAt: 1,
  }
  disk.runs.set(id, run)
  return run
}

const summary = (id: string) => ({ id, title: id, folder: "/work/app" })
const savedChat = (id: string) => ({
  ...summary(id),
  updatedAt: 1,
  isPinned: false,
  archivedAt: null,
  status: "running",
  isUnread: false,
  branch: null,
  pullRequests: null,
  isWatching: false,
  worktree: null,
  settledAt: null,
  unsettledAt: null,
  askedAt: null,
  delegation: null,
  limit: null,
})
const savedTurn = (status: string) =>
  JSON.stringify({
    id: `${status}-turn`,
    startedAt: 1,
    endedAt: status === "completed" ? 2 : undefined,
    prompt: {
      id: "p1",
      text: "Review the diff",
      attachments: [],
      model: claude,
      access: "edits",
    },
    model: claude,
    parts: [
      { type: "text", id: "t", text: "Half of it is fine", startedAt: 1 },
    ],
    status,
  })

// What the last launch left behind.
cutOff("half-done", review, { chatId: "half-done-chat" })
cutOff("just-done", review, { chatId: "just-done-chat" })
cutOff("never-started", review, { chatId: "never-started-chat" })
cutOff("risky-script", build)
cutOff("safe-script", { ...build, retries: 1 })
cutOff("waits-for-person", approve, { status: "waiting" })
cutOff(
  "wait-is-over",
  { id: "w", title: "w", kind: "wait", minutes: 1 },
  { status: "waiting", wakeAt: 2 }
)

const answers: Record<string, (args: Record<string, unknown>) => unknown> = {
  load_history: () => ({ chats: [], projects: [], drafts: [] }),
  load_chat: ({ chatId }) => ({
    ...savedChat(String(chatId)),
    data: JSON.stringify({ queue: [] }),
    turns: [savedTurn(chatId === "half-done-chat" ? "running" : "completed")],
  }),
  load_workflows: () => ({
    workflows: [...disk.workflows.values()].map((one) => JSON.stringify(one)),
    runs: [...disk.runs.values()].map((one) => JSON.stringify(one)),
  }),
  save_workflow: ({ id, data }) => {
    disk.workflows.set(String(id), JSON.parse(String(data)))
    return null
  },
  save_workflow_run: ({ id, workflowId, key, data }) => {
    if (isDiskFull) throw new Error("The disk is full")
    for (const run of disk.runs.values()) {
      if (run.id !== id && run.workflowId === workflowId && run.key === key) {
        throw new Error("UNIQUE constraint failed")
      }
    }
    disk.runs.set(String(id), JSON.parse(String(data)))
    return null
  },
  delete_workflow: ({ id }) => {
    disk.workflows.delete(String(id))
    for (const run of disk.runs.values()) {
      if (run.workflowId === id) disk.runs.delete(run.id)
    }
    return null
  },
  delete_workflow_run: ({ id }) => {
    disk.runs.delete(String(id))
    return null
  },
  run_workspace_script: () => script(),
  repository_pull_requests: () => pullRequests,
  list_worktrees: () => [],
  workspace_branches: () => ({ current: "main", main: "main", names: [] }),
}

const stubs = {
  isTauri: true,
  window: globalThis,
  addEventListener: (name: string, run: () => void) => {
    if (name === "focus") focus.push(run)
  },
  localStorage: { getItem: () => null, setItem: () => undefined },
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: clearTimeout,
  __TAURI_INTERNALS__: {
    transformCallback: (callback: (message: unknown) => void) =>
      callbacks.push(callback) - 1,
    unregisterCallback: () => undefined,
    invoke: async (command: string, args: Record<string, unknown>) => {
      calls.push({ command, args })
      return answers[command]?.(args) ?? null
    },
  },
}
const originals = Object.keys(stubs).map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
)
Object.assign(globalThis, stubs)
afterAll(async () => {
  useWorkflowStore.setState({ workflows: [], runs: [] })
  useChatStore.setState({ chats: {}, saved: {} })
  await settle()
  setSystemTime()
  // Read at a time that is ahead of the clock again, it would stay fresh.
  queryClient.clear()
  for (const [name, original] of originals) {
    if (original) Object.defineProperty(globalThis, name, original)
    else Reflect.deleteProperty(globalThis, name)
  }
})

const { queryClient } = await import("@/lib/query-client")
const { endSession, useChatStore } = await import("@/lib/chat/store")
const { startHistory } = await import("@/lib/chat/history")
const { finalAnswer } = await import("@/lib/chat/delegates")
const { stopEverything } = await import("@/lib/background/runner")
const { addWorkflow, getRun, getWorkflow, useWorkflowStore } = await import(
  "@/lib/workflows/store"
)
const {
  answerRun,
  cancelWorkflowRun,
  deleteWorkflow,
  enableWorkflow,
  holdWorkflows,
  resumeWorkflowRun,
  runWorkflow,
  startWorkflows,
} = await import("@/lib/workflows/runner")

const settle = () => new Promise((resolve) => setTimeout(resolve, 30))
const received = new Map<number, number>()
const chatOf = (runId: string, step = 0) =>
  getRun(runId)?.states[step]?.chatId ?? ""
const lastTurn = (chatId: string) =>
  useChatStore.getState().chats[chatId]?.turns.at(-1)

/** Has the agent of a chat answer and end its reply. */
async function finish(
  chatId: string,
  text: string,
  outcome: "completed" | "failed" = "completed"
): Promise<void> {
  const opened = calls.findLast(
    ({ command, args }) => command === "open_session" && args.chatId === chatId
  )
  if (!opened) throw new Error("Its agent never started")
  const { id } = opened.args.events as { id: number }
  const index = received.get(id) ?? 0
  received.set(id, index + 1)
  const events: SessionEvent[] = [
    { type: "text", id: crypto.randomUUID(), delta: text },
    { type: "turnEnded", outcome, message: null },
  ]
  callbacks[id]?.({ message: events, index })
  await settle()
}

/** Moves the clock on and looks, like after the computer slept. */
async function pass(minutes: number): Promise<void> {
  setSystemTime(Date.now() + minutes * 60_000)
  for (const look of focus) look()
  await settle()
}

const scriptRuns = () =>
  calls.filter(({ command }) => command === "run_workspace_script").length

beforeAll(async () => {
  // Other test files share these stores, and can have read the history first.
  await startHistory()
  useChatStore.setState({
    chats: {},
    saved: Object.fromEntries(
      ["half-done-chat", "just-done-chat"].map((id) => [
        id,
        {
          ...summary(id),
          updatedAt: new Date(1),
          status: "interrupted" as const,
        },
      ])
    ),
  })
  useWorkflowStore.setState({ workflows: [], runs: [] })
  holdWorkflows(false)
  await startWorkflows()
  await settle()
})

test("after a restart, an agent goes on in its own chat", async () => {
  const chat = useChatStore.getState().chats["half-done-chat"]
  expect(chat?.turns).toHaveLength(2)
  expect(chat?.turns[1]?.prompt?.text).toContain("where you left off")
  expect(chat?.turns[1]?.prompt?.sentBy?.kind).toBe("workflow")
  await finish("half-done-chat", "All of it is fine")
  expect(getRun("half-done")).toMatchObject({
    status: "completed",
    states: [{ output: "All of it is fine" }],
  })
})

test("after a restart, a step that had finished isn't done again", () => {
  expect(getRun("just-done")).toMatchObject({
    status: "completed",
    states: [{ output: "Half of it is fine", attempts: 1 }],
  })
  expect(useChatStore.getState().chats["just-done-chat"]?.turns).toHaveLength(1)
})

test("after a restart, an agent that never started does, once", () => {
  const chat = useChatStore.getState().chats["never-started-chat"]
  expect(chat?.turns).toHaveLength(1)
  expect(chat?.turns[0]?.prompt?.text).toStartWith("Review the diff\n")
})

test("after a restart, a script that was cut off isn't repeated by itself", () => {
  expect(getRun("risky-script")).toMatchObject({
    status: "paused",
    states: [{ status: "failed" }],
  })
  expect(getRun("risky-script")?.states[0]?.error).toContain("closed")
  expect(scriptRuns()).toBe(0)
})

test("after a restart, a script that is safe to repeat runs again later", async () => {
  expect(getRun("safe-script")).toMatchObject({
    status: "running",
    states: [{ status: "failed" }],
  })
  await pass(4)
  expect(scriptRuns()).toBe(0)
  await pass(2)
  expect(scriptRuns()).toBe(1)
  expect(getRun("safe-script")).toMatchObject({
    status: "completed",
    states: [{ output: "built", attempts: 2 }],
  })
})

test("after a restart, approvals still wait and waits that passed are over", () => {
  expect(getRun("waits-for-person")?.states[0]?.status).toBe("waiting")
  expect(getRun("wait-is-over")?.status).toBe("completed")
})

test("goes from an agent to an approval to the next agent", async () => {
  await addWorkflow(workflow("release", { steps: [review, approve, fix] }))
  const { id } = await runWorkflow("release", {
    origin: "person",
    input: "PR 7",
  })
  await settle()
  expect(lastTurn(chatOf(id))?.prompt?.text).toStartWith("Review PR 7\n")
  await finish(chatOf(id), "Two bugs")
  expect(getRun(id)?.states[1]?.status).toBe("waiting")
  await pass(60)
  expect(getRun(id)?.states[2]?.status).toBe("pending")
  await answerRun(id, "ok", { isApproved: true, note: "Only the first" })
  await settle()
  expect(chatOf(id, 2)).not.toBe(chatOf(id))
  expect(lastTurn(chatOf(id, 2))?.prompt?.text).toStartWith(
    "Fix this: Two bugs (Approved: Only the first)\n"
  )
  await finish(chatOf(id, 2), "Fixed")
  expect(getRun(id)?.status).toBe("completed")
  // What is on disk is what is shown.
  expect(disk.runs.get(id)?.status).toBe("completed")
})

test("nothing starts on a step that couldn't be saved", async () => {
  await addWorkflow(workflow("full-disk", { steps: [approve, build] }))
  const { id } = await runWorkflow("full-disk", { origin: "person" })
  await settle()
  const before = scriptRuns()
  isDiskFull = true
  expect(answerRun(id, "ok", { isApproved: true, note: "" })).rejects.toThrow(
    "full"
  )
  await settle()
  expect(getRun(id)?.states[0]?.status).toBe("waiting")
  expect(scriptRuns()).toBe(before)
  isDiskFull = false
  await answerRun(id, "ok", { isApproved: true, note: "" })
  await settle()
  expect(scriptRuns()).toBe(before + 1)
  expect(getRun(id)?.status).toBe("completed")
})

test("a script's result that couldn't be saved isn't run again", async () => {
  await addWorkflow(workflow("late-save", { steps: [build] }))
  const before = scriptRuns()
  script = () => {
    isDiskFull = true
    return { output: "shipped", success: true, timedOut: false }
  }
  const { id } = await runWorkflow("late-save", { origin: "person" })
  await settle()
  expect(getRun(id)?.states[0]?.status).toBe("running")
  isDiskFull = false
  script = () => ({ output: "built", success: true, timedOut: false })
  await pass(1)
  expect(getRun(id)).toMatchObject({
    status: "completed",
    states: [{ output: "shipped" }],
  })
  expect(scriptRuns()).toBe(before + 1)
})

test("an agent that says it's blocked pauses the run, and resuming goes on", async () => {
  await addWorkflow(workflow("blocked"))
  const { id } = await runWorkflow("blocked", { origin: "person" })
  await settle()
  const chatId = chatOf(id)
  await finish(chatId, "I looked.\n\nBLOCKED: The branch is gone")
  expect(getRun(id)).toMatchObject({
    status: "paused",
    states: [{ error: "The branch is gone" }],
  })
  await resumeWorkflowRun(id)
  await settle()
  expect(chatOf(id)).toBe(chatId)
  expect(useChatStore.getState().chats[chatId]?.turns).toHaveLength(2)
  await finish(chatId, "Done")
  expect(finalAnswer(lastTurn(chatId))).toBe("Done")
  expect(getRun(id)?.status).toBe("completed")
})

test("the same key never starts a second run", async () => {
  await addWorkflow(workflow("once", { steps: [approve] }))
  const start = () => runWorkflow("once", { origin: "agent", key: "request" })
  const first = await start()
  const second = await start()
  expect(second.id).toBe(first.id)
})

test("a second run in the same folder waits for the first", async () => {
  await addWorkflow(workflow("queue", { steps: [approve] }))
  const first = await runWorkflow("queue", { origin: "person" })
  const second = await runWorkflow("queue", { origin: "person" })
  await settle()
  expect(getRun(second.id)?.status).toBe("queued")
  await cancelWorkflowRun(first.id)
  await settle()
  expect(getRun(first.id)?.status).toBe("cancelled")
  expect(getRun(second.id)?.status).toBe("running")
})

test("cancelling stops the agent and starts nothing after it", async () => {
  await addWorkflow(workflow("cancel", { steps: [review, approve] }))
  const { id } = await runWorkflow("cancel", { origin: "person" })
  await settle()
  await cancelWorkflowRun(id)
  await settle()
  expect(getRun(id)?.status).toBe("cancelled")
  expect(getRun(id)?.states[1]?.status).toBe("pending")
  expect(lastTurn(chatOf(id))?.status).not.toBe("completed")
})

test("a schedule runs once when it's due, not again after a restart", async () => {
  const due = Date.now() + 60_000
  await addWorkflow(
    workflow("hourly", {
      steps: [approve],
      triggers: [
        {
          type: "schedule",
          schedule: { type: "interval", everySeconds: 3600 },
          nextRunAt: due,
        },
      ],
    })
  )
  const own = () =>
    useWorkflowStore
      .getState()
      .runs.filter(({ workflowId }) => workflowId === "hourly")
  await pass(0.5)
  expect(own()).toHaveLength(0)
  await pass(1)
  expect(own()).toMatchObject([{ origin: "schedule", status: "running" }])
  // The last run isn't over, so the next one is left out.
  await pass(61)
  expect(own()).toHaveLength(1)
  const [trigger] = getWorkflow("hourly")?.triggers ?? []
  expect(trigger?.type === "schedule" && trigger.nextRunAt).toBeGreaterThan(
    Date.now()
  )
  await enableWorkflow("hourly", false)
  await cancelWorkflowRun(own()[0]?.id ?? "")
  await pass(120)
  expect(own()).toHaveLength(1)
})

test("only pull requests opened later, and not from forks, start one", async () => {
  const pull = (number: number, isCrossRepository = false) => ({
    number,
    title: `Change ${number}`,
    url: `https://github.com/a/b/pull/${number}`,
    headRefName: "x",
    isDraft: false,
    isCrossRepository,
    mergeable: "mergeable",
  })
  pullRequests = [pull(4)]
  await addWorkflow(
    workflow("pulls", {
      steps: [approve],
      workspace: "worktree",
      triggers: [{ type: "pullRequest" }],
    })
  )
  const own = () =>
    useWorkflowStore
      .getState()
      .runs.filter(({ workflowId }) => workflowId === "pulls")
  await pass(2)
  expect(own()).toHaveLength(0)
  pullRequests = [pull(7), pull(6, true), pull(5), pull(4)]
  await pass(2)
  await pass(2)
  expect(own().map(({ input }) => input)).toEqual([
    "https://github.com/a/b/pull/5",
    "https://github.com/a/b/pull/7",
  ])
  expect(own()[0]?.title).toBe("pulls: #5 Change 5")
  // Told apart by number, so an old one that is open again isn't new.
  expect(getWorkflow("pulls")?.triggers).toEqual([
    { type: "pullRequest", after: 7 },
  ])
})

test("deleting a workflow calls off its runs and forgets them", async () => {
  await addWorkflow(workflow("gone", { steps: [approve] }))
  const { id } = await runWorkflow("gone", { origin: "person" })
  await runWorkflow("gone", { origin: "person" })
  await deleteWorkflow("gone")
  expect(getWorkflow("gone")).toBeUndefined()
  expect(getRun(id)).toBeUndefined()
  expect(disk.runs.has(id)).toBe(false)
})

test("Stop Everything pauses a run, and quitting leaves it to go on", async () => {
  await addWorkflow(workflow("stopped"))
  const { id } = await runWorkflow("stopped", { origin: "person" })
  await settle()
  stopEverything(false)
  await settle()
  expect(getRun(id)?.status).toBe("paused")
  await resumeWorkflowRun(id)
  await settle()
  expect(getRun(id)?.states[0]?.status).toBe("running")
  // What `stopEverything` does when rcode quits.
  holdWorkflows()
  endSession(chatOf(id), true)
  await settle()
  expect(disk.runs.get(id)).toMatchObject({
    status: "running",
    states: [{ status: "running" }],
  })
  holdWorkflows(false)
})
