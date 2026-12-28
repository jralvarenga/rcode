import { endTurn } from "@/lib/chat/events"
import { withHandoff } from "@/lib/chat/handoff"
import type { ChatTurn, Conversation, SideChat } from "@/models/chat"

/** What `/btw` is called, after the command of other agents with that name. */
const COMMAND = /^\s*\/btw(?=\s|$)\s*/i
const TITLE_CHARS = 80

const NOTE =
  "This is a side question about the conversation below, asked without interrupting it. Another agent may still be working in that conversation, so its last reply can be unfinished. Only read and explain: never edit files, run commands that change anything, or take over its work. Answer briefly."

/**
 * Reads a side question from what was written in a chat's composer: the text
 * after `/btw`, empty when nothing follows it. Anything else isn't one.
 */
export function readSideQuestion(text: string): string | undefined {
  const match = COMMAND.exec(text)
  return match ? text.slice(match[0].length).trim() : undefined
}

/** Names a side chat after its first question, on one line. */
export function sideTitle(question: string): string {
  const line = question.replace(/\s+/g, " ").trim()
  return line.length > TITLE_CHARS
    ? `${line.slice(0, TITLE_CHARS - 1).trimEnd()}…`
    : line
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

interface PromptOptions {
  question: string
  /** The chat's turns the side chat knows. */
  chatTurns: readonly ChatTurn[]
  /** The side chat's own earlier questions and answers. */
  sideTurns: readonly ChatTurn[]
  folder: string | undefined
}

/**
 * The first message of a side chat's agent: what it may do, the chat and the
 * side chat so far, then the question.
 */
export function sidePrompt({
  question,
  chatTurns,
  sideTurns,
  folder,
}: PromptOptions): string {
  const { text } = withHandoff(question, [...chatTurns, ...sideTurns], folder)
  return `${NOTE}\n\n${text}`
}

/** Ends a turn that has no agent writing it anymore, as stopped. */
export function settleTurn(turn: ChatTurn, now: number): ChatTurn {
  if (turn.status !== "running") return turn
  const ended = endTurn(
    asConversation("settle", [turn]),
    "interrupted",
    undefined,
    now
  )
  return ended.turns[0] ?? turn
}

/**
 * The turns a chat kept from a side chat starts with: the parent's up to where
 * the side chat started, then the side chat's own. Nothing is left running.
 */
export function keptTurns(
  chatTurns: readonly ChatTurn[],
  side: SideChat,
  now: number
): { fromChat: ChatTurn[]; fromSide: ChatTurn[] } {
  const settle = (turn: ChatTurn) => settleTurn(turn, now)
  return {
    fromChat: turnsUntil(chatTurns, side.fromTurnId).map(settle),
    fromSide: side.turns.map(settle),
  }
}

/** Wraps turns in a conversation, for the reducers that work on one. */
export function asConversation(
  id: string,
  turns: ChatTurn[],
  folder?: string
): Conversation {
  return {
    id,
    title: "",
    folder,
    updatedAt: new Date(),
    turns,
    queue: [],
    requests: [],
  }
}
