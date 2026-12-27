import { isWriting } from "@/lib/chat/written"
import type { ChatTurn } from "@/models/chat"

/** What an agent answered, as Markdown, without the work in between. */
export function replyText(turn: ChatTurn): string {
  return turn.parts
    .flatMap((part) => (isWriting(part) ? [part.text.trim()] : []))
    .filter(Boolean)
    .join("\n\n")
}

/** A chat as Markdown up to a reply, that one included. */
export function transcript(turns: readonly ChatTurn[], turnId: string): string {
  const end = turns.findIndex(({ id }) => id === turnId)
  return turns
    .slice(0, end + 1)
    .flatMap((turn) => {
      const asked = turn.prompt?.text.trim()
      const answered = replyText(turn)
      return [
        ...(asked ? [`## You\n\n${asked}`] : []),
        ...(answered ? [`## ${turn.model.name}\n\n${answered}`] : []),
      ]
    })
    .join("\n\n")
}
