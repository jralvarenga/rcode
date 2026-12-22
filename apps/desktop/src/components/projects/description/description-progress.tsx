import { Button } from "@repo/ui/components/button"
import { Trace } from "@repo/ui/components/trace"
import { Square } from "lucide-react"
import { useLayoutEffect, useRef } from "react"

import { AgentIcon } from "@/components/agent-icon"
import { PieceIn } from "@/components/chat/piece-in"
import { Markdown } from "@/components/chat/reply/markdown"
import { ToolRow } from "@/components/chat/reply/tool-row"
import { DescriptionSheet } from "@/components/projects/description/description-sheet"
import { useElapsed } from "@/hooks/chat/use-elapsed"
import { formatDuration, summarize } from "@/lib/chat/activity"
import { type Describing, dismissDescribing } from "@/lib/projects/describe"
import { findDocument } from "@/lib/projects/describe-prompt"
import type { ToolPart } from "@/models/chat"

/** What it did last. The rest is only counted. */
const SHOWN_STEPS = 5
const NONE: ToolPart[] = []

interface Props {
  projectId: string
  run: Describing
}

/** An agent at work on the description: what it reads, then what it writes. */
export function DescriptionProgress({ projectId, run }: Props) {
  const { work, project, path } = run
  const turn = work.turns.at(-1)
  const parts = turn?.parts ?? []
  const elapsed = useElapsed(turn?.startedAt ?? 0)
  const text = findDocument(parts, false)
  const steps = parts.filter(
    (part): part is ToolPart => part.type === "tool" && !part.tool.parentId
  )
  const summary = summarize(steps)
  const scrollRef = useRef<HTMLDivElement>(null)
  const isFollowing = useRef(true)

  // Follows the text until the person scrolls away from its end.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs for new text
  useLayoutEffect(() => {
    const element = scrollRef.current
    if (element && isFollowing.current) {
      element.scrollTop = element.scrollHeight
    }
  }, [text])

  return (
    <DescriptionSheet
      actions={
        <Button
          onClick={() => dismissDescribing(projectId)}
          size="sm"
          variant="ghost"
        >
          <Square className="size-3 fill-current" />
          Stop
        </Button>
      }
      note={formatDuration(elapsed)}
      path={path}
      project={project}
    >
      <div className="flex items-center gap-2 px-5 pb-4 text-sm" role="status">
        {turn && <AgentIcon agent={turn.model.agent} />}
        <span className="shimmer motion-reduce:shimmer-none">
          {text
            ? "Writing the description"
            : steps.length
              ? "Reading the project"
              : "Getting started"}
        </span>
        {summary && (
          <span className="min-w-0 truncate text-muted-foreground">
            {summary}
          </span>
        )}
      </div>
      {text ? (
        <div
          className="max-h-96 scroll-fade overflow-y-auto border-t border-transparent px-5 pt-1 pb-6"
          onScroll={({ currentTarget: element }) => {
            isFollowing.current =
              element.scrollHeight - element.scrollTop - element.clientHeight <
              40
          }}
          ref={scrollRef}
        >
          <Markdown isStreaming text={text} />
        </div>
      ) : (
        steps.length > 0 && (
          <div className="px-5 pb-5">
            <Trace>
              {steps.slice(-SHOWN_STEPS).map((part) => (
                <PieceIn key={part.id}>
                  <ToolRow
                    folder={work.folder}
                    isLatest={part === steps.at(-1)}
                    nested={NONE}
                    part={part}
                  />
                </PieceIn>
              ))}
            </Trace>
          </div>
        )
      )}
    </DescriptionSheet>
  )
}
