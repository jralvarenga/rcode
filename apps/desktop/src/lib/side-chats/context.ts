import { endTurn } from "@/lib/chat/events"
import type { ChatSummary, ChatTurn, Conversation } from "@/models/chat"

/** What `/btw` is called, after the command of other agents with that name. */
const COMMAND = /^\s*\/btw(?=\s|$)\s*/i

/** What a side chat is called until its first message names it. */
export const SIDE_TITLE = "Side chat"

/** Tells a side chat's agent what it's in, before the chat it's about. */
export const sideNote =
  "[This is a side chat about the earlier conversation below, asked without interrupting it. Another agent may still be working there, in this same folder, so its last reply can be unfinished. Answer what I ask here. Don't take over or go on with its work, and don't change files unless I ask you to.]"

/**
 * Reads a side question from what was written in a chat's composer: the text
 * after `/btw`, empty when nothing follows it. Anything else isn't one.
 */
export function readSideQuestion(text: string): string | undefined {
  const match = COMMAND.exec(text)
  return match ? text.slice(match[0].length).trim() : undefined
}

type Chats = {
  chats: Record<string, Conversation>
  saved: Record<string, ChatSummary>
}

/**
 * The chat whose own folder a chat works in when it has no project. A side chat
 * works in its chat's, since it's about the same files.
 */
export function folderChatOf(
  chat: Pick<ChatSummary, "id" | "folder" | "sideOf">
): string {
  return !chat.folder && chat.sideOf ? chat.sideOf.chatId : chat.id
}

/** The side chats of a chat, opened or not, the latest first. */
export function sideChatsOf(
  { chats, saved }: Chats,
  parentId: string
): (ChatSummary | Conversation)[] {
  return Object.values<ChatSummary>({ ...saved, ...chats })
    .filter(({ sideOf }) => sideOf?.chatId === parentId)
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
}

/** The chat's turns up to the one a side chat started at, that one included. */
export function turnsUntil(
  turns: readonly ChatTurn[],
  turnId: string | undefined
): ChatTurn[] {
  const index = turnId ? turns.findIndex(({ id }) => id === turnId) : -1
  // Edited away since: what is there now is the closest.
  return index < 0 ? [...turns] : turns.slice(0, index + 1)
}

/**
 * What a side chat knows from before its own messages: its chat up to where it
 * was started. Nothing for any other chat.
 */
export function sideContext(
  { sideOf }: Pick<ChatSummary, "sideOf">,
  chats: Record<string, Conversation>
): ChatTurn[] {
  const parent = sideOf && chats[sideOf.chatId]
  return parent ? turnsUntil(parent.turns, sideOf.turnId) : []
}

/** Ends a turn that has no agent writing it anymore, as stopped. */
export function settleTurn(turn: ChatTurn, now: number): ChatTurn {
  if (turn.status !== "running") return turn
  const alone: Conversation = {
    id: "settle",
    title: "",
    folder: undefined,
    updatedAt: new Date(now),
    turns: [turn],
    queue: [],
    requests: [],
  }
  return endTurn(alone, "interrupted", undefined, now).turns[0] ?? turn
}
