import { isWriting } from "@/lib/chat/written"
import { countLineComments } from "@/lib/line-comments/format"
import type { ChatTurn } from "@/models/chat"

/** One message of a chat, as the outline beside the thread shows it. */
export type OutlineEntry = {
  id: string
  /** The scroller item to bring into view. */
  target: string
  /** Every scroller item of the message, to tell when it's in view. */
  items: string[]
  title: string
  /** The start of the reply, without Markdown. */
  preview: string
}

const PREVIEW_LENGTH = 240

/** The messages of a chat, each with a title and the start of its reply. */
export function outlineTurns(
  turns: readonly ChatTurn[]
): readonly OutlineEntry[] {
  return turns.map((turn, index) => {
    const reply = `${turn.id}-reply`
    const isSwitch = Boolean(
      turn.prompt && index > 0 && turns[index - 1]?.model.id !== turn.model.id
    )
    const items = [turn.id, reply]
    if (isSwitch) items.push(`${turn.id}-checkpoint`)
    return {
      id: turn.id,
      target: turn.prompt ? turn.id : reply,
      items,
      title: titleOf(turn),
      preview: previewOf(turn),
    }
  })
}

function titleOf(turn: ChatTurn): string {
  const { prompt } = turn
  if (!prompt) return "Continued on its own"
  const line = prompt.text
    .split("\n")
    .map((text) => text.trim())
    .find(Boolean)
  if (line) return line
  const { lineComments } = prompt
  if (lineComments?.length) return countLineComments(lineComments.length)
  const names = prompt.attachments.map((attachment) => attachment.name)
  return names.length > 0 ? names.join(", ") : "Message"
}

function previewOf(turn: ChatTurn): string {
  const text = turn.parts
    .filter(isWriting)
    .map((part) => part.text)
    .join(" ")
  const plain = plainText(text)
  if (plain) return plain.slice(0, PREVIEW_LENGTH)
  if (turn.status === "running") return "Working…"
  if (turn.status === "failed") {
    return plainText(turn.error ?? "Failed").slice(0, PREVIEW_LENGTH)
  }
  if (turn.status === "interrupted") return "Stopped"
  return ""
}

/** Markdown read as plain text, on one line. */
export function plainText(markdown: string): string {
  return (
    markdown
      .replace(/```[\s\S]*?(```|$)/g, " ")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/`([^`]*)`/g, "$1")
      .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
      .replace(/(\*\*|\*|~~)(\S(?:.*?\S)?)\1/g, "$2")
      // Underscores only mark emphasis between words, not inside one.
      .replace(/(^|[^\w])(__|_)(\S(?:.*?\S)?)\2(?![\w])/g, "$1$3")
      .replace(/\s+/g, " ")
      .trim()
  )
}
