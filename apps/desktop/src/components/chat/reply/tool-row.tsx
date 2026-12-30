import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
} from "@repo/ui/components/code-block"
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@repo/ui/components/trace"
import { cn } from "@repo/ui/lib/utils"
import { memo, useLayoutEffect, useRef, useState } from "react"

import { IntegrationIcon } from "@/components/chat/integration-icon"
import { PieceIn } from "@/components/chat/piece-in"
import { DiffView } from "@/components/chat/reply/diff-view"
import { LineCount } from "@/components/chat/reply/line-count"
import { ToolIcon } from "@/components/chat/tool-icon"
import { ArrivalProvider, useIsNew } from "@/contexts/chat/arrival-context"
import { useWorkspace } from "@/contexts/chat/workspace-context"
import { useElapsed } from "@/hooks/chat/use-elapsed"
import { countLines, toolSubject, toolVerb } from "@/lib/chat/activity"
import { findIntegration } from "@/lib/chat/integrations"
import type { ToolPart } from "@/models/chat"

/** Quicker commands never open, so their output doesn't flash by. */
const OPEN_AFTER_MS = 1000
/** Shared, so a row without calls under it keeps its props. */
const NONE: ToolPart[] = []

interface Props {
  part: ToolPart
  /** What a subagent did, for the call that started it. */
  nested: ToolPart[]
  folder: string | undefined
  /** Whether it's what the agent did last, and the agent is still at it. */
  isLatest: boolean
}

/**
 * One tool call. A long command opens to show its output as it arrives, until
 * the agent does something else.
 */
export const ToolRow = memo(function ToolRow({
  part,
  nested,
  folder,
  isLatest,
}: Props) {
  const { tool, startedAt, endedAt } = part
  const workspace = useWorkspace()
  const [open, setOpen] = useState<boolean>()
  const isNew = useIsNew()
  const outputRef = useRef<HTMLPreElement>(null)
  const elapsed = useElapsed(startedAt, endedAt)
  const integration = findIntegration(tool)
  const isRunning = tool.status === "running"
  const isLongCommand =
    tool.kind === "command" && isLatest && elapsed >= OPEN_AFTER_MS
  const output = tool.output?.trimEnd()
  const isWholeCommand = tool.kind === "command" && tool.subject.includes("\n")
  const hasDetails = Boolean(
    output || tool.diffs.length || nested.length || isWholeCommand
  )

  const isOpen = hasDetails && (open ?? (isLongCommand && Boolean(output)))

  // Follows a running command, the way a terminal does.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs for new output
  useLayoutEffect(() => {
    const element = outputRef.current
    if (element && isRunning) element.scrollTop = element.scrollHeight
  }, [output, isRunning, isOpen])

  const line = (
    <TraceLine
      status={
        isRunning ? "running" : tool.status === "failed" ? "error" : undefined
      }
    >
      <TraceIcon>
        {integration ? (
          <IntegrationIcon integration={integration} />
        ) : (
          <ToolIcon kind={tool.kind} subject={tool.subject} />
        )}
      </TraceIcon>
      <TraceTitle title={tool.subject}>
        {toolVerb(tool)}{" "}
        <span
          className={
            tool.kind === "command" ? "font-mono text-[0.92em]" : undefined
          }
        >
          {toolSubject(tool, folder)}
        </span>
      </TraceTitle>
      <LineCount {...countLines([tool])} />
    </TraceLine>
  )
  if (!hasDetails) return line

  return (
    <TraceCollapsible onOpenChange={setOpen} open={isOpen}>
      <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="flex flex-col gap-2">
        {/* What is reopened has already come in. */}
        <ArrivalProvider startsNew={isNew && open === undefined}>
          {nested.length > 0 && (
            <Trace>
              {nested.map((child) => (
                <PieceIn key={child.id}>
                  <ToolRow
                    folder={folder}
                    isLatest={false}
                    nested={NONE}
                    part={child}
                  />
                </PieceIn>
              ))}
            </Trace>
          )}
          {tool.diffs.map((diff) => (
            <PieceIn key={diff.path}>
              <DiffView
                comments={
                  workspace && {
                    chatId: workspace.chatId,
                    place: `reply:${tool.id}`,
                  }
                }
                diff={diff}
                folder={folder}
              />
            </PieceIn>
          ))}
          {(output || isWholeCommand) && (
            <PieceIn>
              <CodeBlock size="sm">
                {output && (
                  <CodeBlockActions>
                    <CodeBlockCopyButton value={output} />
                  </CodeBlockActions>
                )}
                <CodeBlockContent
                  className={cn(
                    "scroll-fade",
                    // Small while it streams, so little moves when it closes.
                    open === undefined ? "max-h-32" : "max-h-60"
                  )}
                  ref={outputRef}
                  wrap
                >
                  {[isWholeCommand && `$ ${tool.subject}`, output]
                    .filter(Boolean)
                    .join("\n\n")}
                </CodeBlockContent>
              </CodeBlock>
            </PieceIn>
          )}
        </ArrivalProvider>
      </TraceCollapsibleContent>
    </TraceCollapsible>
  )
})
