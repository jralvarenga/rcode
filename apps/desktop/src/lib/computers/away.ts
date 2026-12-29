import type { SessionAnswer } from "@/models/agents/session"
import type { Conversation, Prompt } from "@/models/chat"

/** A secret as a card gives it: the value, or a 1Password reference. */
type SecretSource = string | { reference: string; account?: string }

/** What a chat does through the computer its agent works on. */
export type AwayAgent = {
  send: (chat: Conversation, prompt: Prompt) => Promise<void>
  stop: (chat: Conversation) => Promise<void>
  answer: (
    chat: Conversation,
    requestId: string,
    reply: SessionAnswer
  ) => Promise<void>
  /** Answers a secret card of the task there, or declines it without. */
  answerSecret: (
    chat: Conversation,
    requestId: string,
    values: Record<string, SecretSource> | null
  ) => Promise<void>
}

let known: AwayAgent | undefined

/** Set by what follows those agents, which itself needs the chats. */
export function setAwayAgent(agent: AwayAgent): void {
  known = agent
}

/** The way to the agents that work on other computers (FR-RM-3). */
export function awayAgent(): AwayAgent {
  if (!known) throw new Error("rcode isn’t following other computers yet.")
  return known
}
