import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@repo/ui/components/trace"
import { useMemo, useState } from "react"
import { IntegrationIcon } from "@/components/chat/integration-icon"
import { PieceIn } from "@/components/chat/piece-in"
import { LineCount } from "@/components/chat/reply/line-count"
import { ThinkingRow } from "@/components/chat/reply/thinking-row"
import { ThinkingText } from "@/components/chat/reply/thinking-text"
import { ToolRow } from "@/components/chat/reply/tool-row"
import { ArrivalProvider, useIsNew } from "@/contexts/chat/arrival-context"
import { useElapsed } from "@/hooks/chat/use-elapsed"
import {
  type ActivityPart,
  countLines,
  formatDuration,
  listIntegrations,
  summarize,
} from "@/lib/chat/activity"
import type { ReplyPart, ToolPart } from "@/models/chat"

/** Below this, a running clock says nothing. */
const SHOW_CLOCK_AFTER_MS = 3000
/** Shared, so a row without calls under it keeps its props. */
const NONE: ToolPart[] = []

interface Props {
  parts: ActivityPart[]
  /** Every part of the reply, to find what subagents did. */
  allParts: readonly ReplyPart[]
  startedAt: number
  /** Whether the agent is still at it. */
  isActive: boolean
  /** Whether it waits for an answer. */
  isBlocked: boolean
  /** What is being done before the agent can start. */
  preparing?: string
  folder: string | undefined
}

/**
 * The work between two texts. It lists each step while it happens, then folds
 * into one line that says what was done and how long it took.
 */
export function ActivityBlock({
  parts,
  allParts,
  startedAt,
  isActive: isLatest,
  isBlocked,
  preparing,
  folder,
}: Props) {
  // A tool can go on in the background while the agent writes.
  const isActive =
    isLatest ||
    parts.some((part) => part.type === "tool" && part.tool.status === "running")
  const [open, setOpen] = useState<boolean>()
  const isNew = useIsNew()
  // The calls a subagent made, under the one that started it.
  const nested = useMemo(() => {
    const calls = new Map<string, ToolPart[]>()
    for (const part of allParts) {
      if (part.type !== "tool" || !part.tool.parentId) continue
      const siblings = calls.get(part.tool.parentId)
      if (siblings) siblings.push(part)
      else calls.set(part.tool.parentId, [part])
    }
    return calls
  }, [allParts])
  const lastEnd = Math.max(...parts.map(({ endedAt }) => endedAt ?? 0))
  const endedAt = isActive ? undefined : lastEnd || startedAt
  const elapsed = useElapsed(startedAt, endedAt)
  const thoughts = parts.filter((part) => part.type === "thinking")
  const tools = parts.filter((part) => part.type === "tool")
  const isThinking = tools.length === 0
  const hasContent = isThinking
    ? thoughts.some(({ text }) => text.trim())
    : true

  const summary = isActive ? "" : summarize(parts)
  // The first one stands for the work, as in T3 Code.
  const integration = isActive ? undefined : listIntegrations(parts)[0]
  const doneTitle = isThinking
    ? `Thought for ${formatDuration(elapsed)}`
    : summary
      ? summary[0]?.toUpperCase() + summary.slice(1)
      : "Worked"
  const activeTitle = isBlocked
    ? "Waiting for you"
    : isThinking
      ? (preparing ?? "Thinking")
      : "Working"
  const showsClock = isActive && !isBlocked && elapsed >= SHOW_CLOCK_AFTER_MS

  const line = (
    <TraceLine status={isActive && !isBlocked ? "running" : undefined}>
      {integration && (
        <TraceIcon>
          <IntegrationIcon integration={integration} />
        </TraceIcon>
      )}
      <TraceTitle>{isActive ? activeTitle : doneTitle}</TraceTitle>
      <LineCount {...countLines(tools.map(({ tool }) => tool))} />
      {(showsClock || (!isActive && !isThinking)) && (
        <TraceDescription>{formatDuration(elapsed)}</TraceDescription>
      )}
    </TraceLine>
  )
  if (!hasContent) return <div className="flex h-5 items-center">{line}</div>

  return (
    <TraceCollapsible onOpenChange={setOpen} open={open ?? isActive}>
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent>
        {/* What is reopened has already come in. */}
        <ArrivalProvider startsNew={isNew && open === undefined}>
          {isThinking ? (
            <div className="flex flex-col gap-3">
              {thoughts.map((part) => (
                <ThinkingText key={part.id} part={part} />
              ))}
            </div>
          ) : (
            <Trace>
              {parts.map((part) => (
                <PieceIn key={`${part.type}-${part.id}`}>
                  {part.type === "tool" ? (
                    <ToolRow
                      folder={folder}
                      isLatest={isActive && part === parts.at(-1)}
                      nested={nested.get(part.id) ?? NONE}
                      part={part}
                    />
                  ) : (
                    <ThinkingRow part={part} />
                  )}
                </PieceIn>
              ))}
            </Trace>
          )}
        </ArrivalProvider>
      </TraceCollapsibleContent>
    </TraceCollapsible>
  )
}
