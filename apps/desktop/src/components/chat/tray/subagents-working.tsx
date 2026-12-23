import { cn } from "@repo/ui/lib/utils"
import { ChevronRight } from "lucide-react"

import { WorkingRing } from "@/components/working-ring"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useElapsed } from "@/hooks/chat/use-elapsed"
import { formatDuration } from "@/lib/chat/activity"
import { subagentTitle } from "@/lib/chat/subagents"
import type { ToolPart } from "@/models/chat"

/** Below this, a running clock says nothing. */
const SHOW_CLOCK_AFTER_MS = 3000

interface Props {
  chatId: string
  /** The subagents at work, in the order they started. */
  parts: ToolPart[]
}

/**
 * Says above the composer that subagents are at work, one row each. A row
 * opens that subagent's work in a new tab.
 */
export function SubagentsWorking({ chatId, parts }: Props) {
  const { openSubagent } = useTabActions()
  const count = parts.length

  return (
    <section
      aria-label="Subagents at work"
      className="flex flex-col rounded-xl bg-muted/60 p-1 text-sm"
    >
      {count > 1 && (
        <div className="flex h-7 items-center gap-2 px-2 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">Working</span>
          <span aria-hidden="true">·</span>
          {count} subagents
        </div>
      )}
      {parts.map((part) => (
        <SubagentRow
          isAlone={count === 1}
          key={part.id}
          onOpen={(event) => openSubagent(chatId, part.id, event)}
          part={part}
        />
      ))}
    </section>
  )
}

interface RowProps {
  part: ToolPart
  /** Whether it's the only one, so it says "Working" itself. */
  isAlone: boolean
  onOpen: (event: { metaKey: boolean; ctrlKey: boolean }) => void
}

function SubagentRow({ part, isAlone, onOpen }: RowProps) {
  const elapsed = useElapsed(part.startedAt, undefined)
  const title = subagentTitle(part)

  return (
    <button
      className="group/row flex h-7 w-full min-w-0 cursor-default items-center gap-2 rounded-lg pr-1 pl-2 text-left outline-none hover:bg-foreground/5 focus-visible:ring-3 focus-visible:ring-ring/50"
      data-subagent={part.id}
      onClick={onOpen}
      title={`Open ${title} in a new tab`}
      type="button"
    >
      <WorkingRing className="size-3.5" />
      {isAlone && (
        <span className="shrink-0 shimmer font-medium motion-reduce:shimmer-none">
          Working
        </span>
      )}
      <span
        className={cn(
          "min-w-0 flex-1 truncate",
          isAlone ? "text-muted-foreground" : "text-foreground"
        )}
      >
        {title}
      </span>
      {part.tool.agent && (
        <span className="shrink-0 text-xs text-muted-foreground">
          {part.tool.agent}
        </span>
      )}
      {elapsed >= SHOW_CLOCK_AFTER_MS && (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {formatDuration(elapsed)}
        </span>
      )}
      <ChevronRight
        aria-hidden="true"
        className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 group-hover/row:translate-x-0.5 motion-reduce:transition-none"
      />
    </button>
  )
}
