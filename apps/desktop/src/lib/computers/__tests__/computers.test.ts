import { afterAll, beforeEach, expect, test } from "bun:test"
import { settle, until } from "@/lib/testing/settle"
import type { SessionEvent } from "@/models/agents/session"
import type { ChatModel, Conversation, Prompt } from "@/models/chat"

type Call = { command: string; args: Record<string, unknown> }
type Asked = { method: string; payload: Record<string, unknown> }

/**
 * Stands in for the Rust side and, with `there`, for the other computer. Both
 * ends run in this one page, so each test plays one of them.
 */
const calls: Call[] = []
const asked: Asked[] = []
const callbacks: ((message: unknown) => void)[] = []
let there: (question: Asked) => unknown = () => ({})
/** Where each folder's repository is. */
let repositories: Record<string, string | null> = {}
/** Whether the work that arrives makes its branch. */
let isNewBranch = true
const work = {
  repository: "github.com/me/app",
  branch: "feat/a",
  head: "a".repeat(40),
  changes: null as string | null,
  bundle: null,
}
const answers: Record<string, (args: Record<string, unknown>) => unknown> = {
  list_computers: () => [
    { id: "studio", name: "Studio", address: "http://a:1", addedAt: 1 },
  ],
  ask_computer: ({ method, payload }) => {
    const question = { method, payload } as Asked
    asked.push(question)
    return there(question)
  },
  repository_key: ({ folder }) => repositories[String(folder)] ?? null,
  workspace_machine: () => "Laptop",
  pack_work: () => work,
  receive_work: ({ branch }) => ({ branch, isNew: isNewBranch }),
  remove_worktree: () => null,
  apply_work: () => null,
  restore_worktree: () => false,
  load_history: () => ({ chats: [], projects: [], drafts: [] }),
  save_secrets: ({ secrets }) =>
    Object.fromEntries(
      Object.keys(secrets as object).map((name) => [name, `/s/${name}`])
    ),
  save_attachment: () => "copy.txt",
  read_attachment: () => new TextEncoder().encode("hello").buffer,
  list_worktrees: () => [],
  create_worktree: ({ worktree }) => ({
    path: "/trees/a",
    folder: "/trees/a",
    branch: (worktree as { branch: string }).branch,
    head: work.head,
    isMain: false,
    isCurrent: false,
    isLocked: false,
    isMissing: false,
    committedAt: null,
    subject: null,
  }),
  workspace_branches: () => ({ current: "feat/a", main: "main", names: [] }),
}
const stubs = {
  isTauri: true,
  window: globalThis,
  addEventListener: () => undefined,
  localStorage: { getItem: () => null, setItem: () => undefined },
  requestAnimationFrame: (run: () => void) => setTimeout(run, 0),
  cancelAnimationFrame: clearTimeout,
  __TAURI_INTERNALS__: {
    transformCallback: (callback: (message: unknown) => void) =>
      callbacks.push(callback) - 1,
    unregisterCallback: () => undefined,
    invoke: async (command: string, args: Record<string, unknown> = {}) => {
      calls.push({ command, args })
      return answers[command]?.(args) ?? null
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
const { sendPrompt, startChat, stop, useChatStore } = await import(
  "@/lib/chat/store"
)
const { startHistory } = await import("@/lib/chat/history")
const { startOrchestration } = await import("@/lib/orchestration/runner")
const { runTool } = await import("@/lib/orchestration/tools")
const { answerSecret, requestSecret } = await import(
  "@/lib/orchestration/secrets"
)
const { toTaskRow } = await import("@/lib/chat/delegates")
const { startAwayTasks } = await import("@/lib/computers/follow")
const { answerComputer } = await import("@/lib/computers/answers")
const { moveChat } = await import("@/lib/computers/move")
const { bringDraftBack } = await import("@/lib/computers/start-chat")
const { changeDraft } = await import("@/lib/chat/drafts")
const { useProjectStore } = await import("@/lib/projects/store")
const { turnSchema } = await import("@/models/history")

startOrchestration()
startAwayTasks()
// Outside of the desktop app nothing is saved, or every later test would save.
Object.assign(globalThis, { isTauri: false })
await startHistory()
Object.assign(globalThis, { isTauri: true })

const claude: ChatModel = {
  id: "claude:opus",
  agent: "claude",
  cliId: "opus",
  name: "Opus",
  isDefault: true,
  note: null,
  defaultEffort: null,
  efforts: [{ id: "high", label: "High", modelId: null }],
}
const studio = { id: "studio", name: "Studio" }
const getChat = (id: string) => useChatStore.getState().chats[id]
const received = new Map<number, number>()

/** Reports events as the session of a chat here. */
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

const prompt = (text: string) => ({
  id: crypto.randomUUID(),
  text,
  attachments: [],
  model: claude,
  effort: "high",
  access: "edits" as const,
})

function startParent(): string {
  return startChat({
    title: "Parent",
    folder: "/work/app",
    workspace: { kind: "checkout" },
    prompt: prompt("Go"),
  })
}

/** The other computer's end of a task that says one thing and is over. */
function finishedTask(status: "completed" | "running", text: string) {
  const start = asked.find(({ method }) => method === "startTask")
  const sent = start?.payload.prompt as ReturnType<typeof prompt>
  return {
    state: "new",
    version: `${status}-${text}`,
    isOver: status !== "running",
    isPart: false,
    turns: [
      {
        id: sent.id,
        startedAt: 1,
        prompt: sent,
        model: claude,
        status,
        parts: [{ type: "text", id: "t", startedAt: 1, text }],
      },
    ],
    requests: [],
  }
}

type Result = Record<string, unknown> & { taskId: string }
const delegate = (parent: string, input: Record<string, unknown> = {}) =>
  runTool(parent, "delegate_task", {
    task: "Build it",
    title: "Build",
    computer: "studio",
    ...input,
  }) as Promise<Result>

let parent = ""

beforeEach(async () => {
  useChatStore.setState({ chats: {}, saved: {} })
  await settle(1)
  calls.length = 0
  asked.length = 0
  work.changes = null
  isNewBranch = true
  repositories = { "/work/app": "github.com/me/app" }
  there = () => ({})
  useProjectStore.setState({
    projects: [
      {
        id: "p",
        name: "App",
        folders: ["/work/app"],
        createdAt: 0,
      } as never,
    ],
  })
  queryClient.setQueryData(agentStatusOptions("claude").queryKey, {
    installed: true,
    auth: "signedIn",
  } as never)
  queryClient.setQueryData(agentModelsKey("claude"), [claude])
  parent = startParent()
  await settle()
})

test("a task on another computer comes back as a branch and wakes the agent", async () => {
  let isDone = false
  there = ({ method }) => {
    if (method === "prepare") return { model: claude, effort: "high" }
    if (method === "readTask") {
      return isDone
        ? finishedTask("completed", "Built")
        : finishedTask("running", "Building")
    }
    if (method === "collectTask") return { ...work, changes: "b".repeat(40) }
    return {}
  }
  const { taskId } = await delegate(parent)
  await settle()

  // It got this repository's commits, never more access than its agent has.
  const start = asked.find(({ method }) => method === "startTask")?.payload
  expect(start).toMatchObject({
    chatId: taskId,
    place: { repository: "github.com/me/app", folderName: "app" },
    work: { head: work.head },
    prompt: { access: "edits", sentBy: { computerName: "Laptop" } },
  })
  // No agent starts here for it.
  expect(
    calls.some(
      ({ command, args }) =>
        command === "open_session" && args.chatId === taskId
    )
  ).toBe(false)
  expect(getChat(taskId)?.turns[0]?.parts).toMatchObject([{ text: "Building" }])
  expect(getChat(parent)?.queue).toEqual([])

  isDone = true
  await until(() => Boolean(getChat(parent)?.queue.length))
  expect(getChat(taskId)).toMatchObject({
    branch: "feat/a",
    away: { collectedTurnId: getChat(taskId)?.turns[0]?.id, isCommitted: true },
    turns: [{ status: "completed" }],
  })
  const told = getChat(parent)?.queue
  expect(told).toMatchObject([{ watch: { kind: "task", id: taskId } }])
  expect(told?.[0]?.text).toContain('"branchHere": "feat/a"')
})

test("a task goes on when its computer can't be reached for a while", async () => {
  let isAway = false
  there = ({ method }) => {
    if (method === "prepare") return { model: claude }
    if (isAway) throw new Error("Studio doesn’t answer.")
    if (method === "readTask") return finishedTask("running", "Building")
    return {}
  }
  const { taskId } = await delegate(parent)
  await settle()
  isAway = true
  await until(() => getChat(taskId)?.preparing !== undefined)
  expect(getChat(taskId)).toMatchObject({
    preparing: "Can’t reach Studio",
    turns: [{ status: "running" }],
  })
  isAway = false
  await until(() => getChat(taskId)?.preparing === undefined)
  expect(getChat(taskId)?.preparing).toBeUndefined()
  expect(getChat(taskId)?.turns.at(-1)?.status).toBe("running")
})

test("a task that ends while its computer goes away is still finished", async () => {
  let isAway = false
  there = ({ method, payload }) => {
    if (method === "prepare") return { model: claude }
    if (method === "collectTask") return work
    // It says that it's over, and isn't there when the rest is read.
    if (method === "readTask" && !payload.from && !isAway) {
      isAway = true
      throw new Error("Studio doesn’t answer.")
    }
    return method === "readTask" ? finishedTask("completed", "Built") : {}
  }
  const { taskId } = await delegate(parent)
  await settle(2300)
  expect(isAway).toBe(true)
  expect(getChat(taskId)?.turns.at(-1)?.status).toBe("completed")
})

test("a message sent as the reply before it ends isn't lost", async () => {
  let isSent = false
  let isOver = false
  there = async ({ method }) => {
    if (method === "prepare") return { model: claude }
    if (method === "sendTask") {
      // Its files take longer than the next look.
      await settle(1600)
      isSent = true
      return {}
    }
    if (method !== "readTask") return {}
    const news = finishedTask(isOver ? "completed" : "running", "Built")
    if (!isSent) return news
    const [first] = news.turns
    const next = asked.find(({ method }) => method === "sendTask")
    const sent = next?.payload.prompt as Prompt
    const turn = { ...first, id: sent.id, prompt: sent, status: "running" }
    return {
      ...news,
      version: "next",
      isOver: false,
      turns: [first, turn],
    }
  }
  const { taskId } = await delegate(parent)
  await settle()
  const next = prompt("And test it")
  sendPrompt(taskId, "/work/app", next, "queue")
  isOver = true
  await settle(3200)
  const turns = getChat(taskId)?.turns ?? []
  expect(turns.map(({ prompt }) => prompt?.text)).toEqual([
    "Build it",
    "And test it",
  ])
  expect(turns.at(-1)?.status).toBe("running")
  expect(asked.some(({ method }) => method === "stopTask")).toBe(false)
})

test("a task that never got there starts with the next message", async () => {
  let isAway = true
  there = ({ method }) => {
    if (method === "prepare") return { model: claude }
    if (isAway) throw new Error("Studio doesn’t answer.")
    return method === "readTask" ? { state: "missing" } : {}
  }
  const { taskId } = await delegate(parent)
  await settle()
  expect(getChat(taskId)?.turns.at(-1)?.status).toBe("failed")
  isAway = false
  asked.length = 0
  sendPrompt(taskId, "/work/app", prompt("Try again"), "queue")
  await settle()
  const start = asked.find(({ method }) => method === "startTask")?.payload
  const { text } = (start as { prompt: Prompt }).prompt
  expect(text).toContain("Build it")
  expect(text).toEndWith("Try again")
})

test("a task its computer lost fails instead of waiting forever", async () => {
  there = ({ method }) =>
    method === "prepare"
      ? { model: claude }
      : method === "readTask"
        ? { state: "missing" }
        : {}
  const { taskId } = await delegate(parent)
  await settle()
  expect(getChat(taskId)?.turns.at(-1)).toMatchObject({
    status: "failed",
    error: "Studio doesn’t have this task anymore.",
  })
})

test("what a computer lacks is an error, and nothing is started", async () => {
  there = () => {
    throw new Error("Claude Code can't be used. It isn't signed in.")
  }
  await expect(delegate(parent)).rejects.toThrow("It isn't signed in.")
  await expect(delegate(parent, { computer: "Attic" })).rejects.toThrow(
    "There is: Studio."
  )
  repositories = {}
  await expect(delegate(parent)).rejects.toThrow("no git remote")
  expect(Object.keys(useChatStore.getState().chats)).toEqual([parent])
})

test("stopping a task stops it there", async () => {
  there = ({ method }) =>
    method === "prepare"
      ? { model: claude }
      : method === "readTask"
        ? finishedTask("running", "Building")
        : {}
  const { taskId } = await delegate(parent)
  await settle()
  stop(taskId)
  await settle()
  expect(asked.at(-1)).toMatchObject({
    method: "stopTask",
    payload: { chatId: taskId },
  })
})

const startTask = (chatId: string) =>
  answerComputer("startTask", {
    chatId,
    title: "Build",
    prompt: { ...prompt("Build it"), sentBy: undefined },
    askedFrom: { computerName: "Laptop", title: "Parent" },
    place: { repository: "github.com/me/app", folderName: "app" },
    work,
  })

test("a task from another computer works in a worktree, and starts once", async () => {
  await Promise.all([startTask("task"), startTask("task")])
  await startTask("task")
  await settle()
  expect(getChat("task")).toMatchObject({
    folder: "/work/app",
    worktree: "/trees/a",
    askedFrom: { computerName: "Laptop" },
  })
  expect(getChat("task")?.turns).toHaveLength(1)
  const opened = calls.filter(
    ({ command, args }) => command === "open_session" && args.chatId === "task"
  )
  // It only asks for secrets, so work can't go back and forth.
  expect(opened).toMatchObject([{ args: { tools: "secrets" } }])
  await expect(runTool("task", "list_chats", {})).rejects.toThrow(
    "handed a task"
  )
})

test("a project chat sent to another computer starts once across retries", async () => {
  const request = {
    chatId: "balanced",
    place: { repository: "github.com/me/app", folderName: "app" },
    prompt: {
      ...prompt("Do the work here"),
      sentBy: undefined,
      attachments: [
        {
          id: "shot",
          chatId: "balanced",
          name: "window.png",
          size: 5,
          type: "image/png",
          kind: "image",
          capture: { app: "Safari", title: "Docs" },
        },
      ],
    },
    files: [],
  }
  const start = () => answerComputer("startProjectChat", request)
  const accepted = { chatId: "balanced" }
  expect(await Promise.all([start(), start()])).toEqual([accepted, accepted])
  expect(await start()).toEqual(accepted)
  expect(getChat("balanced")?.folder).toBe("/work/app")
  expect(getChat("balanced")?.askedFrom).toBeUndefined()
  expect(getChat("balanced")?.turns).toHaveLength(1)
  // What a captured window is comes along.
  const [file] = getChat("balanced")?.turns[0]?.prompt?.attachments ?? []
  expect(file?.capture).toMatchObject({ app: "Safari", title: "Docs" })
})

test("a chat that load balancing sent gets a worktree from the remote's latest", async () => {
  const request = {
    chatId: "automatic",
    place: { repository: "github.com/me/app", folderName: "app" },
    prompt: { ...prompt("Do the work here"), sentBy: undefined },
    files: [],
    isAutomatic: true,
  }
  await answerComputer("startProjectChat", request)
  await settle()
  expect(getChat("automatic")?.worktree).toBe("/trees/a")
  const made = calls.findLast(({ command }) => command === "create_worktree")
  expect(made?.args).toMatchObject({
    worktree: { base: null, fromRemote: true, isUnique: true },
  })
  const find = (promptId: string) =>
    answerComputer("findProjectChat", { chatId: "automatic", promptId })
  expect(await find(request.prompt.id)).toEqual({ isStarted: true })
  expect(await find("another")).toEqual({ isStarted: false })
})

test("a draft comes back only when its chat didn't start there", async () => {
  const pending = (id: string) => ({
    computer: { id, name: "Studio" },
    place: { repository: "github.com/me/app", folderName: "app" },
    prompt: prompt("Do it"),
  })
  const bring = async (id: string) => {
    const remoteStart = pending(id)
    changeDraft("sent", { text: "Do it", remoteStart })
    const isBack = await bringDraftBack("sent", remoteStart)
    const draft = useChatStore.getState().drafts.sent
    return { isBack, isWaiting: Boolean(draft?.remoteStart), text: draft?.text }
  }
  const waiting = { isBack: false, isWaiting: true, text: "Do it" }
  const back = { isBack: true, isWaiting: false, text: "Do it" }
  there = () => ({ isStarted: true })
  expect(await bring("studio")).toEqual(waiting)
  there = () => ({ isStarted: false })
  expect(await bring("studio")).toEqual(back)
  // One that can't be asked may have it, unless it was forgotten.
  there = () => {
    throw new Error("It can't be reached.")
  }
  await expect(bring("studio")).rejects.toThrow("reached")
  expect(useChatStore.getState().drafts.sent?.remoteStart).toBeDefined()
  expect(await bring("forgotten")).toEqual(back)
})

test("news of a task comes once there is some", async () => {
  await startTask("news")
  await settle()
  const read = (version?: string) =>
    answerComputer("readTask", { chatId: "news", version }) as Promise<{
      state: string
      version: string
      isOver: boolean
    }>
  let { version, ...first } = await read()
  expect(first).toMatchObject({ state: "new", isOver: false })
  // It can still be starting, which is news too.
  let next = read(version)
  for (;;) {
    const quiet = settle(50).then(() => undefined)
    const news = await Promise.race([next, quiet])
    if (!news) break
    version = news.version
    next = read(version)
  }
  await report("news", say("Done"), end())
  expect(await next).toMatchObject({ state: "new", isOver: true })
  // Only the tasks that computers handed out.
  expect(await answerComputer("readTask", { chatId: parent })).toMatchObject({
    state: "missing",
  })
})

test("a request of another version is refused with words", async () => {
  await expect(answerComputer("dance", {})).rejects.toThrow("older")
  await expect(answerComputer("toString", {})).rejects.toThrow("older")
  await expect(answerComputer("startTask", {})).rejects.toThrow("version")
})

test("a chat moves with its work, and its agent goes on there", async () => {
  work.changes = "b".repeat(40)
  there = ({ method }) => (method === "receiveChat" ? { chatId: "theirs" } : {})
  const moved = moveChat(parent, studio)
  await settle()
  expect(calls.some(({ command }) => command === "interrupt_turn")).toBe(true)
  await report(parent, end("interrupted"))
  await settle(120)
  await moved
  expect(asked.map(({ method }) => method)).toEqual(["prepare", "receiveChat"])
  expect(asked[1]?.payload).toMatchObject({
    goesOn: true,
    work: { changes: work.changes },
    chat: { id: parent, movedFrom: { computerName: "Laptop" } },
  })
  expect(getChat(parent)).toMatchObject({
    movedTo: { ...studio, chatId: "theirs" },
  })
})

test("a chat that moved away doesn't leave a second time", async () => {
  useChatStore.setState(({ chats }) => {
    const chat = chats[parent] as NonNullable<(typeof chats)[string]>
    const movedTo = { ...studio, chatId: "theirs" }
    return { chats: { ...chats, [parent]: { ...chat, movedTo } } }
  })
  await expect(moveChat(parent, studio)).rejects.toThrow("already goes on")
  expect(asked).toEqual([])
})

test("a chat that can't move goes on here", async () => {
  there = ({ method }) => {
    if (method === "receiveChat") throw new Error("Studio stopped answering.")
    return method === "callOffMove" ? { chatId: null } : {}
  }
  // Listened to from the start, since it can fail while this waits.
  const failure = moveChat(parent, studio).then(() => "", String)
  await settle()
  await report(parent, end("interrupted"))
  expect(await failure).toContain("stopped answering")
  await until(() => getChat(parent)?.turns.length === 2)
  expect(getChat(parent)?.movedTo).toBeUndefined()
  expect(getChat(parent)?.turns.at(-1)).toMatchObject({
    status: "running",
    prompt: { text: "Resume work from where you left off." },
  })
})

test("a chat that may have got there doesn't go on here too", async () => {
  there = ({ method }) => {
    if (method === "prepare") return {}
    throw new Error("Studio stopped answering.")
  }
  // Listened to from the start, since it can fail while this waits.
  const failure = moveChat(parent, studio).then(() => "", String)
  await settle()
  await report(parent, end("interrupted"))
  expect(await failure).toContain("may be there already")
  await settle()
  expect(getChat(parent)?.turns.at(-1)?.status).toBe("interrupted")
})

test("nothing is stopped for a computer that can't take the chat", async () => {
  there = () => {
    throw new Error("There is no project of github.com/me/app there.")
  }
  await expect(moveChat(parent, studio)).rejects.toThrow("no project")
  expect(getChat(parent)?.turns.at(-1)?.status).toBe("running")
  expect(calls.some(({ command }) => command === "interrupt_turn")).toBe(false)
})

function movedChat(id: string): Record<string, unknown> {
  const chat = getChat(parent) as Conversation
  const [turn] = chat.turns
  const file = {
    id: "file",
    chatId: parent,
    name: "note.txt",
    size: 5,
    type: "text/plain",
    kind: "text",
    saved: "old.txt",
  }
  return {
    goesOn: true,
    place: { repository: "github.com/me/app", folderName: "app" },
    work: { ...work, branch: "main", changes: "b".repeat(40) },
    files: [{ id: "file", data: btoa("hello") }],
    chat: {
      id,
      title: "Moved",
      turns: [
        turnSchema.parse({
          ...turn,
          status: "interrupted",
          prompt: { ...turn?.prompt, attachments: [file] },
        }),
      ],
      queue: [],
      movedFrom: { computerName: "Studio", moveId: "trip", folder: "/far" },
    },
  }
}

test("a chat that arrives gets its work, its files and its agent", async () => {
  await answerComputer("receiveChat", movedChat("moved"))
  await settle()
  const chat = getChat("moved")
  expect(chat).toMatchObject({
    title: "Moved",
    folder: "/work/app",
    worktree: "/trees/a",
    turns: [
      {
        status: "interrupted",
        prompt: { attachments: [{ chatId: "moved", saved: "copy.txt" }] },
      },
      { status: "running" },
    ],
  })
  // The main branch stays the project's own.
  const branch = calls.find(({ command }) => command === "receive_work")?.args
  expect(branch?.branch).toBe("rcode/moved")
  const applied = calls.find(({ command }) => command === "apply_work")?.args
  expect(applied).toEqual({ folder: "/trees/a", changes: "b".repeat(40) })
  const sent = calls.findLast(({ command }) => command === "send_turn")?.args
  expect(String(sent?.text)).toContain('It worked in "/far" there')
  expect(
    await answerComputer("callOffMove", { moveId: "trip", chatId: "moved" })
  ).toEqual({ chatId: "moved" })
})

test("a move that was called off doesn't come in anymore", async () => {
  const late = movedChat("late")
  const { chat } = late as { chat: { movedFrom: { moveId: string } } }
  chat.movedFrom.moveId = "off"
  const callOff = { moveId: "off", chatId: "late" }
  expect(await answerComputer("callOffMove", callOff)).toEqual({ chatId: null })
  await expect(answerComputer("receiveChat", late)).rejects.toThrow(
    "called off"
  )
  expect(getChat("late")).toBeUndefined()
  const removed = calls.find(({ command }) => command === "remove_worktree")
  expect(removed?.args).toMatchObject({ deleteBranch: true })
})

test("work that can't be put here keeps a branch that was here", async () => {
  isNewBranch = false
  const { apply_work } = answers
  answers.apply_work = () => {
    throw new Error("This checkout has changes of its own.")
  }
  const chat = movedChat("broken")
  const { movedFrom } = chat.chat as { movedFrom: { moveId: string } }
  movedFrom.moveId = "broken"
  try {
    await expect(answerComputer("receiveChat", chat)).rejects.toThrow("changes")
  } finally {
    if (apply_work) answers.apply_work = apply_work
  }
  const removed = calls.find(({ command }) => command === "remove_worktree")
  expect(removed?.args).toMatchObject({ deleteBranch: false })
})

test("a chat only takes the place of one that moved away", async () => {
  const taken = movedChat(parent)
  const other = taken.chat as { movedFrom: { moveId: string } }
  other.movedFrom.moveId = "second"
  const { chatId } = (await answerComputer("receiveChat", taken)) as {
    chatId: string
  }
  expect(chatId).not.toBe(parent)

  useChatStore.setState(({ chats }) => ({
    chats: {
      ...chats,
      [parent]: {
        ...(chats[parent] as Conversation),
        movedTo: { ...studio, chatId: parent },
      },
    },
  }))
  other.movedFrom.moveId = "third"
  expect(await answerComputer("receiveChat", taken)).toEqual({ chatId: parent })
  expect(getChat(parent)?.movedTo).toBeUndefined()
})

const KEY = "made-up-key-for-this-test"
const card = {
  type: "secret" as const,
  id: "card-1",
  label: "Deploy key",
  reason: "To deploy",
  fields: [{ name: "value", label: "Deploy key" }],
  isSingle: true,
}

test("a task's secret card there is answered from here, and saved there", async () => {
  there = ({ method }) => {
    if (method === "prepare") return { model: claude }
    if (method === "readTask") {
      const news = finishedTask("running", "Needs a key")
      const turnId = news.turns[0]?.id ?? ""
      return { ...news, requests: [{ ...card, turnId }] }
    }
    return {}
  }
  const { taskId } = await delegate(parent)
  await settle(800)
  const task = getChat(taskId)
  expect(task && toTaskRow(task as never)).toMatchObject({
    status: "waiting",
    wantsSecret: true,
    line: "Needs a secret",
  })
  const request = task?.requests[0]
  if (request?.type !== "secret") throw new Error("There is no card")
  await answerSecret(taskId, request, { value: KEY })
  expect(asked.at(-1)).toMatchObject({
    method: "answerTaskSecret",
    payload: { chatId: taskId, requestId: "card-1", values: { value: KEY } },
  })
  // Nothing is saved on this computer, where the task doesn't run.
  expect(calls.some(({ command }) => command === "save_secrets")).toBe(false)
  expect(getChat(taskId)?.requests).toEqual([])
  expect(JSON.stringify(useChatStore.getState())).not.toContain(KEY)
})

test("a task from another computer saves the secret answered there here", async () => {
  await startTask("task-secret")
  await settle()
  const turnId = getChat("task-secret")?.turns.at(-1)?.id ?? ""
  const waiting = requestSecret("task-secret", { ...card, turnId }, 60_000)
  const id = getChat("task-secret")?.requests[0]?.id
  await answerComputer("answerTaskSecret", {
    chatId: "task-secret",
    requestId: id,
    values: { value: KEY },
  })
  expect(await waiting).toMatchObject({ status: "saved", file: "/s/value" })
  expect(
    calls.find(({ command }) => command === "save_secrets")?.args.secrets
  ).toEqual({ value: KEY })
  expect(JSON.stringify(useChatStore.getState())).not.toContain(KEY)
})
