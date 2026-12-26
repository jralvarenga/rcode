import { create } from "zustand"

import type { SessionEvent } from "@/models/agents/session"
import type { Conversation } from "@/models/chat"

/** A predicted next message, for the reply it follows. */
export type Suggestion = { text: string; turnId: string }

/**
 * What each chat's agent predicts the person writes next. It lives only in
 * memory: after a restart the agent's guess is stale anyway.
 */
export const useSuggestions = create<Record<string, Suggestion>>()(() => ({}))

/** Takes back a chat's suggestion, as sending or dismissing it does. */
export function clearSuggestion(chatId: string): void {
  if (!useSuggestions.getState()[chatId]) return
  useSuggestions.setState((all) => {
    const { [chatId]: _, ...rest } = all
    return rest
  }, true)
}

/**
 * Keeps the last suggestion among `events`, when the chat's last reply is one
 * the person asked for and it completed. A watch or the agent's own work has
 * no one waiting to answer it.
 */
export function noteSuggestion(
  chatId: string,
  chat: Conversation | undefined,
  events: readonly SessionEvent[]
): void {
  const event = events.findLast(({ type }) => type === "suggestion")
  if (event?.type !== "suggestion") return
  const turn = chat?.turns.at(-1)
  const canOffer =
    event.text.trim() &&
    turn?.status === "completed" &&
    turn.prompt &&
    !turn.prompt.watch &&
    !turn.prompt.sentBy
  if (!canOffer) {
    clearSuggestion(chatId)
    return
  }
  useSuggestions.setState({ [chatId]: { text: event.text, turnId: turn.id } })
}

/** The suggestion to show in a chat's composer, or `undefined`. */
export function offeredSuggestion(
  suggestion: Suggestion | undefined,
  chat: Conversation | undefined,
  draft: string
): string | undefined {
  const turn = chat?.turns.at(-1)
  if (!suggestion || draft || turn?.id !== suggestion.turnId) return undefined
  return turn.status === "completed" && chat?.queue.length === 0
    ? suggestion.text
    : undefined
}
