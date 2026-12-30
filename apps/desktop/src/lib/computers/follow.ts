import { endAway, showAway, useChatStore } from "@/lib/chat/store"
import { setAwayAgent } from "@/lib/computers/away"
import {
  askComputer,
  fetchComputerName,
  packWork,
  receiveWork,
} from "@/lib/computers/commands"
import { packFiles } from "@/lib/computers/files"
import { placeOfFolder } from "@/lib/computers/place"
import type { Answer } from "@/lib/computers/requests"
import { errorMessage } from "@/lib/errors"
import { branchName } from "@/lib/worktrees/branch-name"
import { workFolder } from "@/lib/worktrees/workspace"
import type { SessionAnswer } from "@/models/agents/session"
import type { ChatTurn, Conversation, Prompt } from "@/models/chat"
import type { AwayTask } from "@/models/computer"

/** A reply grows many times a second, and this is soon enough to read it. */
const LOOK_EVERY_MS = 700
const FIRST_RETRY_MS = 2000
const LAST_RETRY_MS = 60_000

type News = Extract<Answer<"readTask">, { state: "new" }>
type AwayChat = Conversation & { away: AwayTask }

/** The chats whose message is on its way to their computer. */
const sending = new Set<string>()
const followed = new Set<string>()
/** Chats to read whole again, since something said here was lost. */
const doubtful = new Set<string>()
let isStarted = false

/** Follows the agents that work on other computers, from now on (FR-RM-3). */
export function startAwayTasks(): void {
  if (isStarted) return
  isStarted = true
  setAwayAgent({ send, stop, answer, answerSecret })
  useChatStore.subscribe((state, before) => {
    if (state.chats === before.chats) return
    for (const [id, chat] of Object.entries(state.chats)) {
      if (chat === before.chats[id] || !isGoingOn(chat)) continue
      // A message that starts a reply is sent right after this.
      queueMicrotask(() => void follow(id))
    }
  })
}

function getChat(id: string): Conversation | undefined {
  return useChatStore.getState().chats[id]
}

/** Whether it works, or waits for a secret card that outlived its reply. */
function isGoingOn(chat: Conversation | undefined): chat is AwayChat {
  return (
    Boolean(chat?.away) &&
    (chat?.turns.at(-1)?.status === "running" ||
      Boolean(chat?.requests.some(({ type }) => type === "secret")))
  )
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Brings a message to the computer that does the work. */
async function send(chat: Conversation, prompt: Prompt): Promise<void> {
  const { id, away } = chat
  if (!away) return
  const { computer } = away
  sending.add(id)
  try {
    showAway(id, { preparing: `Sending the work to ${computer.name}` })
    await deliver(chat, away, prompt).catch(async (error: unknown) => {
      // It can have got there with nobody to hear the answer.
      const there = await askComputer(computer.id, "readTask", {
        chatId: id,
      }).catch(() => null)
      const isThere =
        there?.state === "new" && there.turns.some(({ id }) => id === prompt.id)
      if (!isThere) throw error
    })
  } finally {
    sending.delete(id)
    showAway(id, { preparing: undefined })
  }
  const last = getChat(id)?.turns.at(-1)
  if (last?.id === prompt.id && last.status === "running") void follow(id)
  // It was stopped on the way.
  else await askComputer(computer.id, "stopTask", { chatId: id })
}

/**
 * What was asked before and never got there, when the task still has to start.
 * `undefined` once the computer has it.
 */
async function findLost(
  { id, turns }: Conversation,
  computerId: string
): Promise<string[] | undefined> {
  const earlier = turns.slice(0, -1)
  if (earlier.some(({ parts }) => parts.length)) return undefined
  if (earlier.length) {
    const there = await askComputer(computerId, "readTask", { chatId: id })
    if (there.state !== "missing") return undefined
  }
  return earlier.flatMap(({ prompt }) => prompt?.text ?? [])
}

async function deliver(
  chat: Conversation,
  away: AwayTask,
  prompt: Prompt
): Promise<void> {
  const { id, title, delegation } = chat
  const { computer } = away
  const lost = await findLost(chat, computer.id)
  if (!lost) {
    const files = await packFiles([prompt])
    await askComputer(computer.id, "sendTask", { chatId: id, prompt, files })
    return
  }
  const parent = delegation && getChat(delegation.parentId)
  const folder = parent && workFolder(parent)
  const [computerName, place, work] = await Promise.all([
    fetchComputerName(),
    folder ? placeOfFolder(folder) : undefined,
    folder && away.takesWork
      ? packWork(folder, { withChanges: false })
      : undefined,
  ])
  if (work) showAway(id, { away: { ...away, head: work.head } })
  const { sentBy } = prompt
  await askComputer(computer.id, "startTask", {
    chatId: id,
    title,
    prompt: {
      ...prompt,
      text: [...lost, prompt.text].join("\n\n"),
      sentBy: sentBy && { ...sentBy, computerName },
    },
    askedFrom: { computerName, title: parent?.title ?? title },
    place,
    work,
  })
}

async function stop({ id, away }: Conversation): Promise<void> {
  if (!away) return
  await askComputer(away.computer.id, "stopTask", { chatId: id })
}

async function answer(
  { id, away }: Conversation,
  requestId: string,
  reply: SessionAnswer
): Promise<void> {
  if (!away) return
  try {
    const answered = { chatId: id, requestId, reply }
    await askComputer(away.computer.id, "answerTask", answered)
  } catch (error) {
    doubtful.add(id)
    throw error
  }
}

async function answerSecret(
  { id, away }: Conversation,
  requestId: string,
  values: Record<
    string,
    string | { reference: string; account?: string }
  > | null
): Promise<void> {
  if (!away) return
  try {
    const answered = { chatId: id, requestId, values }
    await askComputer(away.computer.id, "answerTaskSecret", answered)
  } finally {
    // What it says now is read again, whatever happened.
    doubtful.add(id)
  }
}

/** Shows what an agent does on another computer until its work is over. */
async function follow(id: string): Promise<void> {
  if (sending.has(id) || followed.has(id)) return
  followed.add(id)
  let version: string | undefined
  let retryAfter = FIRST_RETRY_MS
  try {
    for (;;) {
      const chat = getChat(id)
      if (!isGoingOn(chat)) return
      const { computer } = chat.away
      if (doubtful.delete(id)) version = undefined
      let news: Answer<"readTask">
      try {
        news = await askComputer(computer.id, "readTask", {
          chatId: id,
          version,
          from: chat.turns.at(-1)?.id,
        })
        // It was asked before a message that is on its way now.
        if (sending.has(id)) {
          version = undefined
          await wait(LOOK_EVERY_MS)
          continue
        }
        if (news.state === "new" && news.isOver) await finish(id)
      } catch {
        // What it said last may not be shown yet, so it says it again.
        version = undefined
        // The work goes on there, so this waits for as long as it takes.
        showAway(id, { preparing: `Can’t reach ${computer.name}` })
        await wait(retryAfter)
        retryAfter = Math.min(retryAfter * 2, LAST_RETRY_MS)
        continue
      }
      retryAfter = FIRST_RETRY_MS
      if (getChat(id)?.preparing) showAway(id, { preparing: undefined })
      if (news.state === "missing") {
        endAway(id, `${computer.name} doesn’t have this task anymore.`)
        return
      }
      if (news.state === "new") {
        version = news.version
        if (!news.isOver) show(id, news)
      }
      await wait(LOOK_EVERY_MS)
    }
  } finally {
    followed.delete(id)
    // A message sent while this ended had nobody to follow it.
    if (isGoingOn(getChat(id))) void follow(id)
  }
}

/** Joins what the other computer says with what is known here. */
function joinTurns(chat: Conversation, news: News): ChatTurn[] {
  const start = news.isPart
    ? chat.turns.findIndex(({ id }) => id === news.turns[0]?.id)
    : 0
  const known = new Map(chat.turns.map((turn) => [turn.id, turn]))
  const turns = news.turns.map(
    (turn): ChatTurn => ({
      ...turn,
      // Its files are on that computer, unless they were sent from here.
      prompt:
        known.get(turn.id)?.prompt ??
        (turn.prompt && {
          ...turn.prompt,
          attachments: turn.prompt.attachments.map(
            ({ saved: _, ...file }) => file
          ),
        }),
      // That computer notes the work in the project's knowledge.
      record: { skip: true },
    })
  )
  return [...chat.turns.slice(0, Math.max(0, start)), ...turns]
}

function show(id: string, news: News): void {
  const chat = getChat(id)
  if (!isGoingOn(chat)) return
  const turns = joinTurns(chat, news)
  const last = chat.turns.at(-1)
  // It waits behind what that computer does first.
  if (last && !turns.some(({ id }) => id === last.id)) turns.push(last)
  // Between two replies, what it waits for goes on there.
  const now = turns.at(-1)
  if (now && now.status !== "running") {
    turns[turns.length - 1] = { ...now, status: "running", endedAt: undefined }
  }
  showAway(id, { turns, requests: news.requests })
}

/** Brings the commits here, and then says that the work is over. */
async function finish(id: string): Promise<void> {
  const chat = getChat(id)
  if (!isGoingOn(chat)) return
  const { computer } = chat.away
  // All of it, since a subagent can have changed an earlier reply.
  const whole = await askComputer(computer.id, "readTask", { chatId: id })
  if (whole.state !== "new" || !whole.isOver) return
  const collected = await collect(chat, whole.turns.at(-1)?.id)
  const now = getChat(id)
  if (!isGoingOn(now)) return
  // A message sent meanwhile isn't there yet, and its reply is still to come.
  const last = now.turns.at(-1)?.id
  if (!whole.turns.some(({ id }) => id === last)) {
    if (collected.away) showAway(id, collected)
    return
  }
  showAway(id, {
    turns: joinTurns(now, whole),
    requests: [],
    ...collected,
  })
}

/** Makes a branch here of what a task did there. */
async function collect(
  chat: AwayChat,
  turnId: string | undefined
): Promise<Partial<Pick<Conversation, "away" | "branch">>> {
  const { away, folder, delegation, title } = chat
  const { computer, head } = away
  const isWanted = folder && head && turnId && !delegation?.isCanceled
  if (!isWanted || away.collectedTurnId === turnId) return {}
  const done: AwayTask = {
    ...away,
    collectedTurnId: turnId,
    isCommitted: undefined,
    problem: undefined,
  }
  try {
    const work = await askComputer(computer.id, "collectTask", {
      chatId: chat.id,
      since: head,
    })
    if (work.head === head && !work.changes) return { away: done }
    const name = work.branch ?? branchName(title, "")
    const { branch } = await receiveWork(folder, work, name, true)
    return { away: { ...done, isCommitted: Boolean(work.changes) }, branch }
  } catch (error) {
    return { away: { ...done, problem: errorMessage(error) } }
  }
}
