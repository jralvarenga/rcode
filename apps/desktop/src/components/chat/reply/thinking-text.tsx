import { useState } from "react"

import { PieceIn } from "@/components/chat/piece-in"
import { Markdown } from "@/components/chat/reply/markdown"
import { useSmoothText } from "@/hooks/chat/use-smooth-text"
import type { ThinkingPart } from "@/models/chat"

interface Props {
  part: ThinkingPart
}

/** The agent's thoughts, quieter than what it says. */
export function ThinkingText({ part }: Props) {
  const [startsDone] = useState(Boolean(part.endedAt))
  const { text, isRevealing } = useSmoothText({
    text: part.text,
    isLive: !part.endedAt,
    fromStart: !part.endedAt,
  })
  const markdown = (
    <Markdown isStreaming={isRevealing} look="quiet" text={text} />
  )
  // An old thought that is opened comes in as one piece.
  return startsDone ? <PieceIn>{markdown}</PieceIn> : markdown
}
