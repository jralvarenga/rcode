import { cn } from "@repo/ui/lib/utils"
import { ArrowUpRight, CircleAlert, CircleCheck, Split } from "lucide-react"
import { memo, useMemo } from "react"

import { WorkingRing } from "@/components/working-ring"
import { useIsNew } from "@/contexts/chat/arrival-context"
import { useWorkspace } from "@/contexts/chat/workspace-context"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useElapsed } from "@/hooks/chat/use-elapsed"
import { formatDuration, toolSubject, toolVerb } from "@/lib/chat/activity"
import { type SubagentStep, stepsOf, subagentTitle } from "@/lib/chat/subagents"
import type { ReplyPart, ToolPart } from "@/models/chat"

interface Props {
  parts: ToolPart[]
  /** Every part of the reply, to find what each subagent did. */
  allParts: readonly ReplyPart[]
}

/**
 * Where the agent handed work to subagents: a branch off the reply, one
 * twig each, saying what each one is doing now or what it found. A twig
 * opens that subagent in a new tab.
 */
export function SubagentBranch({ parts, allParts }: Props) {
  const isNew = useIsNew()
  const count = parts.length
  const working = parts.filter(({ tool }) => tool.status === "running").length
  const what = count === 1 ? "a subagent" : `${count} subagents`
  const title = working > 0 ? `Delegating to ${what}` : `Delegated to ${what}`

  return (
    <div className="flex flex-col">
      <div className="flex h-6 items-center gap-2 text-sm text-muted-foreground">
        <Split aria-hidden="true" className="size-4 shrink-0 rotate-90" />
        <span
          className={cn(working > 0 && "shimmer motion-reduce:shimmer-none")}
        >
          {title}
        </span>
      </div>
      <ul>
        {parts.map((part, index) => (
          <li
            className={cn(
              "relative pl-6",
              isNew && "animate-appear motion-reduce:animate-none"
            )}
            key={part.id}
          >
            {/* The branch: a rounded elbow into each twig, and the line on. */}
            <span
              aria-hidden="true"
              className="absolute top-0 left-2 h-4 w-[18px] rounded-bl-md border-b border-l border-border"
            />
            {index < count - 1 && (
              <span
                aria-hidden="true"
                className="absolute top-0 bottom-0 left-2 border-l border-border"
              />
            )}
            <Twig allParts={allParts} part={part} />
          </li>
        ))}
      </ul>
    </div>
  )
}

interface TwigProps {
  part: ToolPart
  allParts: readonly ReplyPart[]
}

const Twig = memo(function Twig({ part, allParts }: TwigProps) {
  const { tool, startedAt, endedAt } = part
  const workspace = useWorkspace()
  const chatId = workspace?.chatId
  const { openSubagent } = useTabActions()
  const steps = useMemo(() => stepsOf(allParts, part.id), [allParts, part.id])
  const elapsed = useElapsed(startedAt, endedAt)
  const isRunning = tool.status === "running"
  const isFailed = tool.status === "failed" || tool.status === "declined"
  const title = subagentTitle(part)
  const line = describe(part, steps, workspace?.folder)

  return (
    <button
      className="group/twig flex w-full min-w-0 cursor-default flex-col gap-0.5 rounded-lg px-2 py-1.5 text-left transition-colors duration-100 outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none motion-reduce:transition-none"
      data-subagent={part.id}
      disabled={!chatId}
      onClick={(event) => chatId && openSubagent(chatId, part.id, event)}
      title={`Open ${title} in a new tab`}
      type="button"
    >
      <span className="flex w-full min-w-0 items-center gap-2 text-sm">
        {isRunning ? (
          <WorkingRing className="shrink-0" />
        ) : isFailed ? (
          <CircleAlert
            aria-label="Failed"
            className="size-4 shrink-0 text-destructive"
            role="img"
          />
        ) : (
          <CircleCheck
            aria-label="Done"
            className="size-4 shrink-0 text-muted-foreground"
            role="img"
          />
        )}
        <span className="min-w-0 truncate font-medium text-foreground">
          {title}
        </span>
        {tool.agent && (
          <span className="shrink-0 text-muted-foreground">{tool.agent}</span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1.5 text-muted-foreground">
          {(!isRunning || elapsed >= 3000) && (
            <span className="tabular-nums">{formatDuration(elapsed)}</span>
          )}
          <ArrowUpRight
            aria-hidden="true"
            className="size-4 opacity-0 transition-opacity duration-100 group-hover/twig:opacity-100 group-focus-visible/twig:opacity-100 motion-reduce:transition-none"
          />
        </span>
      </span>
      {line && (
        <span
          className={cn(
            "truncate pl-6 text-sm text-muted-foreground",
            isRunning && "shimmer motion-reduce:shimmer-none",
            isFailed && "text-destructive"
          )}
        >
          {line}
        </span>
      )}
    </button>
  )
})

/**
 * What a twig says under its name: what the subagent is doing, or what it
 * found once it's done.
 */
function describe(
  { tool }: ToolPart,
  steps: readonly SubagentStep[],
  folder: string | undefined
): string {
  const firstLine = (text: string) =>
    text
      .split("\n")
      .map((line) => line.replace(/[*_`#>]/g, "").trim())
      .find(Boolean) ?? ""
  const last = steps.at(-1)
  if (tool.status !== "running") {
    const answer =
      tool.output ?? steps.findLast((step) => step.type === "subagentText")
    if (typeof answer === "string") return firstLine(answer)
    return answer?.type === "subagentText" ? firstLine(answer.text) : ""
  }
  if (!last) return "Starting"
  if (last.type === "subagentText") return firstLine(last.text)
  return `${toolVerb(last.tool)} ${toolSubject(last.tool, folder)}`
}
