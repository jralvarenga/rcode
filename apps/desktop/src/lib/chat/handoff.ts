import type { ChatAttachment, ChatTurn } from "@/models/chat"

const MAX_CHARS = 24_000

/**
 * Tells an agent that joins a chat what was said before it (FR-CH-2). A long
 * chat keeps its latest messages, along with the files that came with them.
 */
export function withHandoff(
  text: string,
  earlier: readonly ChatTurn[]
): { text: string; attachments: ChatAttachment[] } {
  const said: string[] = []
  const attachments: ChatAttachment[] = []
  let length = 0
  for (const turn of earlier.toReversed()) {
    const reply = turn.parts
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n\n")
    const files = turn.prompt?.attachments ?? []
    const entry = [
      turn.prompt && `User: ${turn.prompt.text}${nameFiles(files)}`,
      reply && `Assistant: ${reply}`,
    ]
      .filter(Boolean)
      .join("\n\n")
    const isTooLong = length + entry.length > MAX_CHARS
    if (isTooLong && said.length) break
    // The end of a very long message is better than nothing.
    said.unshift(isTooLong ? `…${entry.slice(-MAX_CHARS)}` : entry)
    attachments.unshift(...files)
    if (isTooLong) break
    length += entry.length
  }
  if (!said.length) return { text, attachments }
  const context = `<earlier_conversation>\nYou are continuing this conversation, which another agent started.\n\n${said.join("\n\n")}\n</earlier_conversation>`
  return { text: `${context}\n\n${text}`, attachments }
}

function nameFiles(files: readonly ChatAttachment[]): string {
  if (!files.length) return ""
  return `\n[Attached: ${files.map(({ file }) => file.name).join(", ")}]`
}
