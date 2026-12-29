import { delegatesOf, isOver, taskStatus } from "@/lib/chat/delegates"
import { openChat } from "@/lib/chat/history"
import {
  endSession,
  isRunning,
  resumeWork,
  stop,
  useChatStore,
} from "@/lib/chat/store"
import { stopWatches } from "@/lib/chat/watches/runner"
import { endWatch, isActive } from "@/lib/chat/watches/state"
import {
  askComputer,
  fetchComputerName,
  packWork,
} from "@/lib/computers/commands"
import { packFiles } from "@/lib/computers/files"
import { placeOfFolder } from "@/lib/computers/place"
import type { Answer, Payload } from "@/lib/computers/requests"
import { workFolder } from "@/lib/worktrees/workspace"
import type { Conversation, Prompt } from "@/models/chat"
import type { ComputerRef } from "@/models/computer"
import { turnSchema } from "@/models/history"

const STOP_PATIENCE_MS = 15_000
const CALL_OFF_TRIES = 3
const CALL_OFF_AGAIN_MS = 1000

export type MoveInput = { chatId: string; computer: ComputerRef }

/** The chats on their way, so none leaves twice. */
const leaving = new Set<string>()

function getChat(id: string): Conversation | undefined {
  return useChatStore.getState().chats[id]
}

function change(id: string, news: Partial<Conversation>): void {
  useChatStore.setState(({ chats }) => {
    const chat = chats[id]
    return chat ? { chats: { ...chats, [id]: { ...chat, ...news } } } : {}
  })
}

/** Why a chat can't go on on another computer, if it can't. */
export function moveProblem(chat: Conversation): string | undefined {
  if (chat.delegation || chat.askedFrom || chat.away) {
    return "This chat works on another agent’s task, and stays with it."
  }
  if (chat.sideOf) {
    return "A side chat stays with its chat. Keep it as a chat to move it."
  }
  if (chat.movedTo) return "This chat already goes on on another computer."
  if (!chat.turns.length) return "Nothing was sent in this chat yet."
  if (chat.newWorktree || chat.preparing) {
    return "Its worktree isn’t ready yet. Try again in a moment."
  }
  const isWaiting = delegatesOf(useChatStore.getState(), chat.id).some(
    (task) => !isOver(taskStatus(task))
  )
  return isWaiting
    ? "Its agent handed out tasks that aren’t over. Wait for them, or stop them."
    : undefined
}

/**
 * Has a chat go on on another computer (FR-RM-3): with its messages, their
 * files and its work, committed or not. An agent at work stops here and goes on
 * there. This chat stays as it was, and when anything fails it goes on here,
 * unless it may have got there.
 */
export async function moveChat(
  id: string,
  computer: ComputerRef
): Promise<void> {
  if (leaving.has(id)) return
  leaving.add(id)
  try {
    await openChat(id)
    const chat = getChat(id)
    if (!chat) throw new Error("This chat isn’t here anymore.")
    const problem = moveProblem(chat)
    if (problem) throw new Error(problem)
    const goesOn = isRunning(chat)
    const last = chat.turns.findLast(({ prompt }) => prompt)?.prompt
    const place = chat.folder ? await placeOfFolder(chat.folder) : undefined
    // Before anything is stopped, since this is what usually is missing.
    await askComputer(computer.id, "prepare", {
      place,
      target:
        last && (goesOn || chat.queue.length)
          ? {
              provider: last.model.agent,
              model: last.model.cliId,
              effort: last.effort,
            }
          : undefined,
    })
    await send(id, computer, { place, goesOn, last })
  } finally {
    leaving.delete(id)
  }
}

interface Trip {
  place: Payload<"prepare">["place"]
  /** Whether its agent was at work. */
  goesOn: boolean
  last: Prompt | undefined
}

async function send(
  id: string,
  computer: ComputerRef,
  { place, goesOn, last }: Trip
): Promise<void> {
  const queue = getChat(id)?.queue ?? []
  let chatId: string
  // Or the end of the reply would send them here.
  change(id, { queue: [] })
  try {
    await quiet(id)
    const chat = getChat(id)
    if (!chat) throw new Error("This chat isn’t here anymore.")
    chatId = await deliver(chat, queue, computer, { place, goesOn, last })
  } catch (error) {
    change(id, { queue: [...queue, ...(getChat(id)?.queue ?? [])] })
    if (goesOn && last && !(error instanceof UnsureMove)) resumeWork(id, last)
    throw error
  }
  stopWatches(id)
  // A watch can have woken it on the way.
  if (isRunning(getChat(id))) endSession(id)
  change(id, { movedTo: { ...computer, chatId }, queue: [], limit: undefined })
}

/** Stops a chat's agent, with everything it started. */
async function quiet(id: string): Promise<void> {
  stop(id)
  const end = Date.now() + STOP_PATIENCE_MS
  while (isRunning(getChat(id)) && Date.now() < end) {
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  endSession(id, true)
}

async function deliver(
  chat: Conversation,
  queue: readonly Prompt[],
  computer: ComputerRef,
  { place, goesOn }: Trip
): Promise<string> {
  const folder = workFolder(chat)
  const waiting = queue.filter(({ watch }) => !watch)
  const prompts = chat.turns.flatMap(({ prompt }) => prompt ?? [])
  const [computerName, work, files] = await Promise.all([
    fetchComputerName(),
    place && folder ? packWork(folder, { withChanges: true }) : undefined,
    packFiles([...prompts, ...waiting]),
  ])
  const moveId = crypto.randomUUID()
  const { id, title, isPinned, pullRequests, issues, askedAt } = chat
  try {
    const there = await askComputer(computer.id, "receiveChat", {
      goesOn,
      place,
      work,
      files,
      chat: {
        id,
        title,
        isPinned,
        pullRequests,
        issues,
        askedAt: askedAt?.getTime(),
        turns: chat.turns.map((turn) => turnSchema.parse(turn)),
        queue: waiting,
        // They were for this computer, and it ends them.
        watches: chat.watches?.map((watch) =>
          isActive(watch) ? endWatch(watch, "stopped", Date.now()) : watch
        ),
        movedFrom: { computerName, folder, moveId },
      },
    })
    return there.chatId
  } catch (error) {
    // It can have got there with nobody to hear the answer.
    const there = await callOff(computer, { moveId, chatId: id })
    if (!there.chatId) throw error
    return there.chatId
  }
}

/** Nobody knows whether the chat got there, so its agent must not go on here. */
class UnsureMove extends Error {}

/** Calls a move off, and says as which chat it got there if it was too late. */
async function callOff(
  computer: ComputerRef,
  move: Payload<"callOffMove">
): Promise<Answer<"callOffMove">> {
  for (let tries = 1; ; tries++) {
    try {
      return await askComputer(computer.id, "callOffMove", move)
    } catch {
      if (tries === CALL_OFF_TRIES) {
        throw new UnsureMove(
          `${computer.name} stopped answering, so the chat may be there already. Look there before you go on here.`
        )
      }
    }
    await new Promise((resolve) => setTimeout(resolve, CALL_OFF_AGAIN_MS))
  }
}

/** Has a chat that moved go on here too, from where it left. */
export function stayHere(id: string): void {
  change(id, { movedTo: undefined })
}
