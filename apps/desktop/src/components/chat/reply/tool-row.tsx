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

import { PieceIn } from "@/components/chat/piece-in"
import { DiffView } from "@/components/chat/reply/diff-view"
import { LineCount } from "@/components/chat/reply/line-count"
import { TextIn } from "@/components/chat/text-in"
import { useElapsed } from "@/hooks/chat/use-elapsed"
import {
  countLines,
  toolStyles,
  toolSubject,
  toolVerb,
} from "@/lib/chat/activity"
import type { ToolPart } from "@/models/chat"

/** Quicker commands never open, so their output doesn't flash by. */
const OPEN_AFTER_MS = 1000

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
  const [open, setOpen] = useState<boolean>()
  const outputRef = useRef<HTMLPreElement>(null)
  const elapsed = useElapsed(startedAt, endedAt)
  const { icon: Icon } = toolStyles[tool.kind]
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
      className={cn(
        !hasDetails &&
          "in-[a,button]:cursor-default in-[a:hover,button:hover]:text-muted-foreground"
      )}
      status={
        isRunning ? "running" : tool.status === "failed" ? "error" : undefined
      }
    >
      <TraceIcon>
        <PieceIn>
          <Icon />
        </PieceIn>
      </TraceIcon>
      <TraceTitle
        className="overflow-x-clip overflow-y-visible"
        title={tool.subject}
      >
        <TextIn>{toolVerb(tool)}</TextIn>{" "}
        <span
          className={
            tool.kind === "command" ? "font-mono text-[0.92em]" : undefined
          }
        >
          <TextIn>{toolSubject(tool, folder)}</TextIn>
        </span>
      </TraceTitle>
      <LineCount {...countLines([tool])} />
    </TraceLine>
  )
  return (
    <TraceCollapsible onOpenChange={setOpen} open={isOpen}>
      {/* The same elements with and without details, or the line would come in
          again when its first output arrives. */}
      <TraceCollapsibleTrigger
        className={cn(
          !hasDetails && "cursor-default *:data-[slot=trace-icon]:hidden"
        )}
        disabled={!hasDetails}
        // Then it's only text, not a button that never works.
        role={hasDetails ? undefined : "presentation"}
      >
        {line}
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="flex flex-col gap-2">
        {nested.length > 0 && (
          <Trace>
            {nested.map((child) => (
              <ToolRow
                folder={folder}
                isLatest={false}
                key={child.id}
                nested={[]}
                part={child}
              />
            ))}
          </Trace>
        )}
        {tool.diffs.map((diff) => (
          <PieceIn key={diff.path}>
            <DiffView diff={diff} folder={folder} />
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
      </TraceCollapsibleContent>
    </TraceCollapsible>
  )
})
