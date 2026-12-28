import { create } from "zustand"

import { denyRequests, removeBackgroundSession } from "@/lib/agents/read-only"
import { openSession, sendTurn } from "@/lib/agents/session"
import { copyTurn } from "@/lib/chat/branch-off"
import {
  applyEvents,
  endTurn,
  settleSubagents,
  startTurn,
} from "@/lib/chat/events"
import { toSettings, useChatStore } from "@/lib/chat/store"
import { useWorkspacePanel } from "@/lib/chat/workspace-panel"
import { errorMessage } from "@/lib/errors"
import { otherFolders } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
import {
  asConversation,
  keptTurns,
  settleTurn,
  sidePrompt,
  sideTitle,
  turnsUntil,
} from "@/lib/side-chats/context"
import { workFolder } from "@/lib/worktrees/workspace"
import type { SessionEvent } from "@/models/agents/session"
import type { ChatTurn, Conversation, Prompt, SideChat } from "@/models/chat"

type SideChatState = {
  /** The side chat each chat's panel shows, by chat. `null` is a new one. */
  selected: Record<string, string | null>
  /** The side chats whose reply is being written, with all their turns. */
  live: Record<string, Conversation>
  /** Questions written but not asked, by `draftKey`, until rcode quits. */
  drafts: Record<string, string>
}

/**
 * Side chats at work. What they said is saved with their chat (`sideChats`),
 * and only the reply being written lives here, so the chat isn't changed while
 * it streams.
 */
export const useSideChats = create<SideChatState>()(() => ({
  selected: {},
  live: {},
  drafts: {},
}))

/** A side chat's draft, or with no side chat, the one of the chat's next. */
export function draftKey(chatId: string, sideId?: string): string {
  return sideId ?? `new:${chatId}`
}

/** Keeps what is written in a side chat, so closing its panel loses nothing. */
export function writeSideDraft(key: string, text: string): void {
  useSideChats.setState(({ drafts }) => {
    const { [key]: _, ...others } = drafts
    return { drafts: text ? { ...others, [key]: text } : others }
  })
}

/** The agents of side chats, by side chat. One answers all its questions. */
const sessions = new Map<string, Promise<void>>()

function getChat(chatId: string): Conversation | undefined {
  return useChatStore.getState().chats[chatId]
}

/** Replaces a chat's side chats. Only `sideChats` changes. */
function changeSides(
  chatId: string,
  change: (sides: SideChat[]) => SideChat[]
): void {
  useChatStore.setState(({ chats }) => {
    const chat = chats[chatId]
    if (!chat) return {}
    const sideChats = change(chat.sideChats ?? [])
    return { chats: { ...chats, [chatId]: { ...chat, sideChats } } }
  })
}

function saveTurns(chatId: string, sideId: string, turns: ChatTurn[]): void {
  changeSides(chatId, (sides) =>
    sides.map((side) => (side.id === sideId ? { ...side, turns } : side))
  )
}

function setLive(sideId: string, work: Conversation | undefined): void {
  useSideChats.setState(({ live }) => {
    const { [sideId]: _, ...others } = live
    return { live: work ? { ...live, [sideId]: work } : others }
  })
}

/** Shows a side chat in its chat's panel, or a new one with `null`. */
export function selectSideChat(chatId: string, sideId: string | null): void {
  useSideChats.setState(({ selected }) => ({
    selected: { ...selected, [chatId]: sideId },
  }))
}

/**
 * Opens the side chats beside a chat. With a question, it's asked in a new
 * side chat; without one, an empty one waits for it.
 */
export function openSideChat(chatId: string, question = ""): void {
  if (question) askSideChat(chatId, null, question)
  else selectSideChat(chatId, null)
  useWorkspacePanel.getState().select(chatId, "side")
}

/** The turns of a side chat to show, with the reply being written. */
export function sideTurns(side: SideChat, live?: Conversation): ChatTurn[] {
  if (live) return live.turns
  // One cut off by a restart has nobody writing it anymore.
  const last = side.turns.at(-1)
  return last?.status === "running"
    ? [...side.turns.slice(0, -1), settleTurn(last, last.startedAt)]
    : side.turns
}

/**
 * Asks a side chat a question, starting it with `null`, and returns its id.
 * Its agent has the chat's model and checkout, only reads, and never reaches
 * the chat's own agent.
 */
export function askSideChat(
  chatId: string,
  sideId: string | null,
  text: string
): string | undefined {
  const chat = getChat(chatId)
  const question = text.trim()
  if (!chat?.turns.length || !question) return undefined
  const known = sideId
    ? chat.sideChats?.find(({ id }) => id === sideId)
    : undefined
  if (sideId && !known) return undefined
  if (known && useSideChats.getState().live[known.id]) return undefined
  const now = Date.now()
  const last = known?.turns.findLast(({ prompt }) => prompt)?.prompt
  const lastTurn = chat.turns.at(-1)
  const chatPrompt = chat.turns.findLast(({ prompt }) => prompt)?.prompt
  const model = last?.model ?? lastTurn?.model
  if (!model) return undefined
  const effort = last ? last.effort : chatPrompt?.effort
  const side: SideChat = known ?? {
    id: crypto.randomUUID(),
    title: sideTitle(question),
    startedAt: now,
    fromTurnId: lastTurn?.id,
    turns: [],
  }
  const prompt: Prompt = {
    id: crypto.randomUUID(),
    text: question,
    attachments: [],
    model,
    effort,
    access: "ask",
  }
  const earlier = sideTurns(side)
  const turns = [...earlier, startTurn(model, now, prompt)]
  setLive(side.id, asConversation(side.id, turns, chat.folder))
  changeSides(chatId, (sides) =>
    known
      ? sides.map((item) => (item.id === side.id ? { ...side, turns } : item))
      : [...sides, { ...side, turns }]
  )
  selectSideChat(chatId, side.id)
  void run(chatId, side, prompt, earlier)
  return side.id
}

async function run(
  chatId: string,
  side: SideChat,
  prompt: Prompt,
  earlier: ChatTurn[]
): Promise<void> {
  // Reading is all it may do. Whatever asks for more is turned down, and the
  // mode holds back the CLIs that edit without asking.
  const settings = toSettings({ ...prompt, access: "ask", mode: "ask" })
  let text = prompt.text
  try {
    let opened = sessions.get(side.id)
    if (!opened) {
      const chat = getChat(chatId)
      if (!chat) return
      const folder = workFolder(chat)
      // A new agent knows nothing yet: it's told the chat and the side chat.
      text = sidePrompt({
        question: prompt.text,
        chatTurns: turnsUntil(chat.turns, side.fromTurnId),
        sideTurns: earlier,
        folder,
      })
      const started: Promise<void> = openSession({
        chatId: side.id,
        provider: prompt.model.agent,
        folder,
        otherFolders: otherFolders(
          useProjectStore.getState().projects,
          chat.folder
        ),
        settings,
        // The chat's own agent may be at work in the same folder: following
        // changes here would make its changes look like two agents' work.
        followsChanges: false,
        // A stopped agent's last words never reach the next one.
        onEvents: (events) => {
          if (sessions.get(side.id) === started)
            receive(chatId, side.id, events)
        },
      })
      sessions.set(side.id, started)
      opened = started
    }
    await opened
    // Stopped on the way.
    if (useSideChats.getState().live[side.id]?.turns.at(-1)?.id !== prompt.id)
      return
    await sendTurn(side.id, prompt.id, text, [], settings)
  } catch (error) {
    finish(chatId, side.id, "failed", errorMessage(error))
    closeSession(side.id)
  }
}

function receive(chatId: string, sideId: string, events: SessionEvent[]): void {
  denyRequests(sideId, events)
  if (events.some(({ type }) => type === "closed")) sessions.delete(sideId)
  const work = useSideChats.getState().live[sideId]
  if (!work) return
  const now = Date.now()
  let next = applyEvents(work, events, now)
  if (next.requests.length) next = { ...next, requests: [] }
  const isClosed = events.some(({ type }) => type === "closed")
  if (isClosed) next = endTurn(next, "failed", "The agent stopped.", now)
  if (next.turns.at(-1)?.status === "running") {
    setLive(sideId, next)
    return
  }
  setLive(sideId, undefined)
  saveTurns(chatId, sideId, settleSubagents(next, now).turns)
}

/** Ends the reply being written, where it got to. */
function finish(
  chatId: string,
  sideId: string,
  status: Exclude<ChatTurn["status"], "running">,
  error?: string
): void {
  const work = useSideChats.getState().live[sideId]
  if (!work) return
  const now = Date.now()
  setLive(sideId, undefined)
  saveTurns(
    chatId,
    sideId,
    settleSubagents(endTurn(work, status, error, now), now).turns
  )
}

function closeSession(sideId: string): void {
  sessions.delete(sideId)
  // Also removes what the session kept in rcode's data.
  void removeBackgroundSession(sideId).catch(() => undefined)
}

/**
 * Stops a side chat's reply, and its agent: the end of the stopped reply could
 * arrive after the next question and end that one instead. The next question
 * starts another agent, which is told everything again.
 */
export function stopSideChat(chatId: string, sideId: string): void {
  if (!useSideChats.getState().live[sideId]) return
  finish(chatId, sideId, "interrupted")
  closeSession(sideId)
}

/** Deletes a side chat for good, stopping its agent. */
export function deleteSideChat(chatId: string, sideId: string): void {
  setLive(sideId, undefined)
  writeSideDraft(draftKey(chatId, sideId), "")
  closeSession(sideId)
  changeSides(chatId, (sides) => sides.filter(({ id }) => id !== sideId))
  const { selected } = useSideChats.getState()
  if (selected[chatId] === sideId) selectSideChat(chatId, null)
}

/**
 * Stops every side chat of a chat and their agents, when the chat is
 * archived, deleted or everything is stopped. What they said stays.
 */
export function endSideChats(chatId: string): void {
  for (const { id } of getChat(chatId)?.sideChats ?? []) {
    finish(chatId, id, "interrupted")
    if (sessions.has(id)) closeSession(id)
  }
}

/**
 * Turns a side chat into an ordinary chat that starts with the chat up to
 * where it was asked, then its questions and answers, and returns its id.
 */
export async function keepSideChat(
  chatId: string,
  sideId: string
): Promise<string | undefined> {
  const chat = getChat(chatId)
  const side = chat?.sideChats?.find(({ id }) => id === sideId)
  if (!chat || !side || useSideChats.getState().live[sideId]) return undefined
  const id = crypto.randomUUID()
  const now = new Date()
  const { fromChat, fromSide } = keptTurns(chat.turns, side, now.getTime())
  const turns = await Promise.all(
    [...fromChat, ...fromSide].map((turn) => copyTurn(turn, id))
  )
  const branchedAt = turns[fromChat.length - 1]?.id
  const { title, folder, worktree, branch } = chat
  const kept: Conversation = {
    id,
    title: side.title,
    folder,
    worktree,
    branch,
    updatedAt: now,
    // Its branch's pull request can be merged already, which would settle it.
    unsettledAt: now,
    branchedFrom: branchedAt
      ? { chatId, title, turnId: branchedAt }
      : undefined,
    turns,
    queue: [],
    requests: [],
  }
  useChatStore.setState(({ chats }) => ({
    chats: { ...chats, [id]: settleSubagents(kept, now.getTime()) },
  }))
  deleteSideChat(chatId, sideId)
  return id
}
