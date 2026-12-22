import type { ChatTurn } from "@/models/chat"

const MAX_CHARS = 24_000

/**
 * Tells an agent that joins a chat what was said before it (FR-CH-2). A long
 * chat keeps its latest messages.
 */
export function withHandoff(
  text: string,
  earlier: readonly ChatTurn[]
): string {
  const said: string[] = []
  let length = 0
  for (const turn of earlier.toReversed()) {
    const reply = turn.parts
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n\n")
    const entry = [
      turn.prompt && `User: ${turn.prompt.text}`,
      reply && `Assistant: ${reply}`,
    ]
      .filter(Boolean)
      .join("\n\n")
    if (length + entry.length > MAX_CHARS) break
    said.unshift(entry)
    length += entry.length
  }
  if (!said.length) return text
  return `<earlier_conversation>\nYou are continuing this conversation, which another agent started.\n\n${said.join("\n\n")}\n</earlier_conversation>\n\n${text}`
}
