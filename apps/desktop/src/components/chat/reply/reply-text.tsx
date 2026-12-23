import { memo } from "react"

import { Markdown } from "@/components/chat/reply/markdown"
import { useIsNew } from "@/contexts/chat/arrival-context"
import { ReplyTurnContext } from "@/contexts/chat/reply-turn-context"
import { useSmoothText } from "@/hooks/chat/use-smooth-text"
import type { TextPart } from "@/models/chat"

interface Props {
  part: TextPart
  turnId: string
  /** Whether the agent is still writing it. */
  isLive: boolean
}

/** What the agent says, revealed at an even pace as it arrives. */
export const ReplyText = memo(function ReplyText({
  part,
  isLive,
  turnId,
}: Props) {
  const isNew = useIsNew()
  const { text, isRevealing } = useSmoothText({
    text: part.text,
    isLive,
    fromStart: isNew,
  })
  return (
    <ReplyTurnContext.Provider value={turnId}>
      <Markdown isStreaming={isRevealing} text={text} />
    </ReplyTurnContext.Provider>
  )
})
