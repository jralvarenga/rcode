import type { ChatTurn, Prompt } from "@/models/chat"

/** What rcode sends to go on with work that stopped. */
export const RESUME_TEXT = "Resume work from where you left off."

/**
 * The message the work of a chat comes from. What a watch told its agent, and
 * going on after a stop or a limit, are part of the work before them.
 */
export function lastAsked(turns: readonly ChatTurn[]): Prompt | undefined {
  return turns.findLast(
    ({ prompt }) => prompt && !prompt.watch && prompt.text !== RESUME_TEXT
  )?.prompt
}
