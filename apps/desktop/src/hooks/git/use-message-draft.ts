import { useRef, useState } from "react"

export type MessageText = { title: string; body: string }

export type MessageDraft = MessageText & {
  /** What the body's editor opens with. It opens again when `key` changes. */
  opened: { key: string; body: string }
  setTitle: (title: string) => void
  setBody: (body: string) => void
  /** Puts another text in place of what is there. */
  replace: (text: MessageText) => void
  /** The final text, once the field being written is left. */
  settle: () => Promise<MessageText>
}

/**
 * A title and a Markdown body being written. Each follows `suggested` until
 * the person changes it.
 */
export function useMessageDraft(suggested: MessageText): MessageDraft {
  const [written, setWritten] = useState<Partial<MessageText>>({})
  const [seed, setSeed] = useState<{ body: string; count: number }>()
  const latest = useRef<Partial<MessageText>>(written)
  const opening = seed?.body ?? suggested.body

  function write(change: Partial<MessageText>): void {
    latest.current = { ...latest.current, ...change }
    setWritten(latest.current)
  }

  return {
    title: written.title ?? suggested.title,
    body: written.body ?? suggested.body,
    opened: { key: `${seed?.count ?? 0}:${opening}`, body: opening },
    setTitle: (title) => write({ title }),
    setBody: (body) => {
      // From here on a new suggestion doesn't replace the text.
      setSeed((last) => last ?? { body: opening, count: 0 })
      write({ body })
    },
    replace: ({ title, body }) => {
      setSeed((last) => ({ body, count: (last?.count ?? 0) + 1 }))
      write({ title, body })
    },
    settle: async () => {
      // A table keeps what is typed in a cell to itself until it's left.
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur()
      }
      await new Promise((resolve) => setTimeout(resolve))
      const { title, body } = { ...suggested, ...latest.current }
      return { title: title.trim(), body: body.trim() }
    },
  }
}
