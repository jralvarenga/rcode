import { useMessageScroller } from "@repo/ui/components/message-scroller"
import { useEffect } from "react"

import { findMessage, useFoundMessage } from "@/lib/chat/found-message"
import type { ChatTurn } from "@/models/chat"

interface Props {
  chatId: string
  turns: readonly ChatTurn[]
}

/** Scrolls the thread to the message a search found in it. Shows nothing. */
export function FoundMessage({ chatId, turns }: Props) {
  const target = useFoundMessage((state) =>
    state.target?.chatId === chatId ? state.target : undefined
  )
  const { scrollToMessage } = useMessageScroller()
  const isThere = turns.some(({ id }) => id === target?.turnId)

  useEffect(() => {
    if (!target || !isThere) return
    // After the thread's own first scroll, to its last message.
    const frame = requestAnimationFrame(() => {
      const { turnId, source } = target
      scrollToMessage(source === "user" ? turnId : `${turnId}-reply`, {
        align: "start",
        behavior: "auto",
      })
      findMessage(undefined)
    })
    return () => cancelAnimationFrame(frame)
  }, [target, isThere, scrollToMessage])

  return null
}
