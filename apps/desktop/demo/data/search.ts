import type { z } from "zod"

import type { ChatTurn } from "@/models/chat"
import type { ChatPreview, messageMatchesSchema } from "@/models/message-search"

import { savedChats } from "./chats"

type Match = z.input<typeof messageMatchesSchema>[number]

const AROUND = 40

const chats = savedChats.map(({ id, turns }) => ({
  id,
  turns: turns.map((turn) => JSON.parse(turn) as ChatTurn),
}))

function replyOf({ parts }: ChatTurn): string {
  return parts
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n")
}

/** Finds what was searched in the messages the demo starts with. */
export function searchMessages(query: string): Match[] {
  const wanted = query.toLowerCase()
  return chats.flatMap(({ id, turns }) => {
    const found = turns.flatMap((turn, position): Omit<Match, "hits">[] =>
      (
        [
          ["user", turn.prompt?.text ?? ""],
          ["agent", replyOf(turn)],
        ] as const
      ).flatMap(([source, text]) => {
        const at = text.toLowerCase().indexOf(wanted)
        if (at < 0) return []
        const end = at + wanted.length
        return [
          {
            chatId: id,
            turnId: turn.id,
            position,
            source,
            sentAt: turn.startedAt,
            snippet: [
              {
                text: text.slice(Math.max(0, at - AROUND), at),
                isMatch: false,
              },
              { text: text.slice(at, end), isMatch: true },
              { text: text.slice(end, end + AROUND), isMatch: false },
            ],
          },
        ]
      })
    )
    const [best] = found
    return best ? [{ ...best, hits: found.length }] : []
  })
}

export function previewOf(chatId: string, turnId?: string): ChatPreview {
  const turns = chats.find(({ id }) => id === chatId)?.turns ?? []
  const turn = turns.find(({ id }) => id === turnId) ?? turns.at(-1)
  return {
    prompt: turn?.prompt?.text ?? null,
    reply: turn ? replyOf(turn) : null,
  }
}
