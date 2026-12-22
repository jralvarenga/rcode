import {
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@repo/ui/components/trace"
import { Brain } from "lucide-react"
import { memo } from "react"

import { ThinkingText } from "@/components/chat/reply/thinking-text"
import { formatDuration } from "@/lib/chat/activity"
import type { ThinkingPart } from "@/models/chat"

interface Props {
  part: ThinkingPart
}

/** A thought between tool calls. It stays closed, since the work goes on. */
export const ThinkingRow = memo(function ThinkingRow({ part }: Props) {
  const line = (
    <TraceLine status={part.endedAt ? undefined : "running"}>
      <TraceIcon>
        <Brain />
      </TraceIcon>
      <TraceTitle>
        {part.endedAt
          ? `Thought for ${formatDuration(part.endedAt - part.startedAt)}`
          : "Thinking"}
      </TraceTitle>
    </TraceLine>
  )
  if (!part.text.trim()) return line

  return (
    <TraceCollapsible>
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent>
        <ThinkingText part={part} />
      </TraceCollapsibleContent>
    </TraceCollapsible>
  )
})
