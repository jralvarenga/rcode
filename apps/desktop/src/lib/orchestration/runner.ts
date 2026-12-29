import {
  changedFiles,
  clip,
  delegatesOf,
  finalAnswer,
  isDelegate,
  isOver,
  taskStatus,
} from "@/lib/chat/delegates"
import { openChat } from "@/lib/chat/history"
import { agentNames } from "@/lib/chat/options"
import { startChat, stop, useChatStore } from "@/lib/chat/store"
import { stopWatches, wakeAgent } from "@/lib/chat/watches/runner"
import { showError } from "@/lib/errors"
import type { Choice } from "@/lib/orchestration/targets"
import type { ChatSummary, Conversation, Workspace } from "@/models/chat"
import type { AwayTask } from "@/models/computer"
import type { Delegation, TaskStatus } from "@/models/orchestration"

/** How many tasks a chat's agent can have going at once. */
export const MAX_DELEGATES = 8
/** The files a result names. More say less. */
const MAX_FILES = 50

let isStarted = false
/** While rcode quits, how tasks ended is kept for the next launch. */
let isHeld = false
/** Tasks a call waits for, so their answer goes there and not in a message. */
const followed = new Set<string>()

/** Tells agents how the tasks they handed out ended, from now on. */
export function startOrchestration(): void {
  if (isStarted) return
  isStarted = true
  useChatStore.subscribe((state, before) => {
    if (!before.isListed && state.isListed) {
      reportCutOff()
    }
    if (state.chats === before.chats) return
    for (const [id, chat] of Object.entries(state.chats)) {
      if (chat === before.chats[id] || !isPending(chat)) continue
      // What ends a reply also sends what waited, so look once that is done.
      setTimeout(() => report(id), 0)
    }
  })
}

function getChat(id: string): Conversation | undefined {
  return useChatStore.getState().chats[id]
}

function isPending(chat: ChatSummary | Conversation): boolean {
  return Boolean(chat.delegation?.isPending) && isOver(taskStatus(chat))
}

/** Reads the tasks rcode was closed in the middle of, which reports them. */
function reportCutOff(): void {
  for (const chat of Object.values(useChatStore.getState().saved)) {
    if (!chat.delegation?.isPending || chat.archivedAt) continue
    openChat(chat.id)?.catch((error: unknown) =>
      showError(error, `Couldn’t read “${chat.title}”`)
    )
  }
}

/** Changes what is kept about a task. */
export function changeDelegation(
  id: string,
  change: Partial<Delegation>
): void {
  useChatStore.setState(({ chats }) => {
    const chat = chats[id]
    if (!chat?.delegation) return {}
    const delegation = { ...chat.delegation, ...change }
    return { chats: { ...chats, [id]: { ...chat, delegation } } }
  })
}

const outcomes: Partial<Record<TaskStatus, string>> = {
  completed: "finished",
  failed: "failed",
  interrupted: "was stopped",
  cancelled: "was called off",
}

/** Wakes the agent that handed out a task, once, with how it ended. */
async function report(id: string): Promise<void> {
  const chat = getChat(id)
  if (isHeld || !chat?.delegation) return
  if (!isPending(chat) || followed.has(id)) return
  const { parentId, agent } = chat.delegation
  // After a restart, only what is needed was read.
  try {
    await openChat(parentId)
  } catch (error) {
    // It's still owed, so the next launch tries again.
    showError(error, `Couldn’t tell how “${chat.title}” ended`)
    return
  }
  // Another look can have told it, or a message sent it on, meanwhile.
  if (isHeld || getChat(id) !== chat || followed.has(id)) return
  changeDelegation(id, { isPending: false })
  const parent = getChat(parentId)
  if (!parent) return
  const status = taskStatus(chat)
  const title = `${agentNames[agent]} ${outcomes[status] ?? "stopped"}`
  const text = [
    `[Task update · ${chat.title}] ${title}. rcode sent this, not the person.`,
    describeTask(chat),
  ].join("\n\n")
  // Tasks that end while it works are told together.
  const waiting = parent.queue.find(({ watch }) => watch?.kind === "task")
  if (waiting) {
    useChatStore.setState(({ chats }) => ({
      chats: {
        ...chats,
        [parentId]: {
          ...parent,
          queue: parent.queue.map((prompt) =>
            prompt === waiting && prompt.watch
              ? {
                  ...prompt,
                  text: `${prompt.text}\n\n${text}`,
                  watch: {
                    ...prompt.watch,
                    subject: "Several tasks",
                    title: `${prompt.watch.title}, ${title}`,
                  },
                }
              : prompt
          ),
        },
      },
    }))
    return
  }
  wakeAgent(
    parentId,
    { id, kind: "task", subject: chat.title, title, at: Date.now() },
    text
  )
}

/** A task as its result, which an agent reads as JSON. */
export function taskResult(chat: Conversation): Record<string, unknown> {
  const status = taskStatus(chat)
  const last = chat.turns.at(-1)
  const files = changedFiles(chat)
  return {
    taskId: chat.id,
    title: chat.title,
    status,
    provider: last?.model.agent,
    model: last?.model.cliId,
    worktree: chat.worktree,
    ...(chat.away
      ? {
          computer: chat.away.computer.name,
          // Its commits, in the repository of the agent that asked.
          branchHere: chat.branch,
          note: chat.away.isCommitted
            ? "The agent left changes uncommitted. rcode added them as that branch's last commit, “Work that wasn't committed”."
            : undefined,
          problem:
            chat.away.problem &&
            `Its commits couldn't be brought here: ${chat.away.problem}`,
        }
      : { branch: chat.branch }),
    ...(isOver(status)
      ? {
          answer: clip(finalAnswer(last)),
          error: last?.error,
          changedFiles: files.slice(0, MAX_FILES),
          moreFiles: Math.max(0, files.length - MAX_FILES) || undefined,
        }
      : {
          next:
            status === "waiting"
              ? "It waits for the person to answer it in its chat. Tell them if you have nothing else to do. You're woken when it ends."
              : "You're woken with its answer when it ends. Don't wait or poll: go on with other work, or end your reply.",
        }),
  }
}

function describeTask(chat: Conversation): string {
  return JSON.stringify(taskResult(chat), null, 2)
}

interface Task {
  parent: Conversation
  /** The reply that hands it out. */
  turnId?: string
  requestId?: string
  title?: string
  text: string
  choice: Choice
  workspace: Workspace
  /** The computer that does it, when that isn't this one. */
  away?: AwayTask
}

/** Hands a task to an agent in a chat of its own. */
export function startTask({
  parent,
  turnId,
  requestId,
  title,
  text,
  choice,
  workspace,
  away,
}: Task): string {
  const { chats, saved } = useChatStore.getState()
  const working = delegatesOf({ chats, saved }, parent.id).filter(
    (chat) => !isOver(taskStatus(chat))
  )
  if (working.length >= MAX_DELEGATES) {
    throw new Error(
      `${MAX_DELEGATES} tasks are going already. Wait for one to end, or cancel it.`
    )
  }
  return startChat({
    title,
    folder: parent.folder,
    workspace,
    away,
    delegation: {
      parentId: parent.id,
      turnId,
      requestId,
      agent: choice.model.agent,
      startedAt: Date.now(),
      isPending: true,
    },
    prompt: {
      ...choice,
      id: crypto.randomUUID(),
      text,
      attachments: [],
      sentBy: { kind: "chat", id: parent.id, title: parent.title },
    },
  })
}

/** Wakes no agent anymore, because rcode is about to quit. */
export function holdReports(): void {
  isHeld = true
}

/**
 * Marks a task as called off, so nobody is told how it ended. Its parent's
 * agent knows when it did that itself.
 */
export function dropTask(id: string, isByAgent = false): void {
  changeDelegation(id, {
    isCanceled: true,
    canceledAt: isByAgent ? undefined : Date.now(),
    isPending: false,
  })
}

/** Calls a task off. Its agent stops, and nobody is told. */
export function cancelTask(id: string, isByAgent = false): void {
  const chat = getChat(id)
  if (!chat || !isDelegate(chat) || isOver(taskStatus(chat))) return
  dropTask(id, isByAgent)
  // Or what waits would start it again. Its secret cards close too, since
  // nobody would read their answers.
  useChatStore.setState(({ chats }) => {
    const chat = chats[id]
    if (!chat) return {}
    const requests = chat.requests.filter(({ type }) => type !== "secret")
    return { chats: { ...chats, [id]: { ...chat, queue: [], requests } } }
  })
  stopWatches(id)
  stop(id)
}

/** Calls off the tasks handed out from a message on, before it's replaced. */
export function cancelTasksFrom(chatId: string, turnId: string): void {
  const turns = getChat(chatId)?.turns ?? []
  const index = turns.findIndex(({ id }) => id === turnId)
  if (index < 0) return
  const dropped = new Set(turns.slice(index).map(({ id }) => id))
  for (const { id, delegation } of delegatesOf(
    useChatStore.getState(),
    chatId
  )) {
    if (delegation.turnId && dropped.has(delegation.turnId)) cancelTask(id)
  }
}

/** Stops a chat's agent, and the tasks it handed out along with it. */
export function stopWork(id: string): void {
  for (const task of delegatesOf(useChatStore.getState(), id)) {
    cancelTask(task.id)
  }
  stop(id)
}

/**
 * Waits until the work in a chat is over or needs the person, or for as long
 * as given. The work goes on either way.
 */
export function waitForChat(id: string, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const isReady = () => {
      const chat = getChat(id)
      const status = chat && taskStatus(chat)
      return !status || status === "waiting" || isOver(status)
    }
    const finish = () => {
      clearTimeout(timer)
      unsubscribe()
      resolve()
    }
    const unsubscribe = useChatStore.subscribe(() => {
      if (isReady()) finish()
    })
    const timer = setTimeout(finish, ms)
    if (isReady()) finish()
  })
}

/**
 * Waits for a task on behalf of the call that asked, which gets its answer
 * instead of a message. When nobody hears the call anymore, such as after a
 * steer, the message is sent after all.
 */
export async function followTask(
  id: string,
  ms: number,
  isHeard: () => boolean
): Promise<void> {
  followed.add(id)
  try {
    await waitForChat(id, ms)
  } finally {
    followed.delete(id)
  }
  const chat = getChat(id)
  if (!chat || !isPending(chat)) return
  if (isHeard()) changeDelegation(id, { isPending: false })
  else await report(id)
}

/**
 * Notes that the agent has a task's answer, so it isn't woken with it, and
 * takes back a message that was still waiting to tell it.
 */
export function markReported(id: string): void {
  const chat = getChat(id)
  if (!chat?.delegation || !isOver(taskStatus(chat))) return
  const { parentId } = chat.delegation
  if (chat.delegation.isPending) changeDelegation(id, { isPending: false })
  useChatStore.setState(({ chats }) => {
    const parent = chats[parentId]
    const queue = parent?.queue.filter(
      // One about several tasks still has others to tell.
      ({ watch }) =>
        watch?.kind !== "task" ||
        watch.id !== id ||
        watch.subject !== chat.title
    )
    return parent && queue && queue.length < parent.queue.length
      ? { chats: { ...chats, [parentId]: { ...parent, queue } } }
      : {}
  })
}
