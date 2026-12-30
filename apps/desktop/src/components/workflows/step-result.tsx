import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible"
import { ChevronRight } from "lucide-react"

import { Markdown } from "@/components/chat/reply/markdown"
import { firstLine } from "@/lib/workflows/describe"
import type { WorkflowStep } from "@/models/workflow"

interface Props {
  step: WorkflowStep
  output: string
  /** Whether it starts open, for one that says what went wrong. */
  isOpen: boolean
}

/** What a step ended with: its first line, and all of it once opened. */
export function StepResult({ step, output, isOpen }: Props) {
  const isScript = step.kind === "script"
  // A script says how it went at the end.
  const line = isScript ? output.trim().split("\n").at(-1) : firstLine(output)
  // What the person said to an approval is one line most of the time.
  if (step.kind !== "agent" && output.trim() === line) {
    return <p className="text-sm wrap-anywhere text-muted-foreground">{line}</p>
  }
  return (
    <Collapsible defaultOpen={isOpen}>
      <CollapsibleTrigger className="group/result -ml-1 flex max-w-full cursor-default items-center gap-1 rounded-md pr-1.5 text-left text-sm text-muted-foreground transition-colors duration-100 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transition-none">
        <ChevronRight
          aria-hidden="true"
          className="size-4 shrink-0 transition-transform duration-200 group-data-open/result:rotate-90 motion-reduce:transition-none"
        />
        <span className="truncate group-data-open/result:hidden">{line}</span>
        <span className="hidden group-data-open/result:inline">
          {isScript ? "Output" : "Result"}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-250 ease-panel data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
        <div className="mt-1.5 rounded-lg bg-muted/50">
          <div
            className="max-h-80 scroll-fade overflow-y-auto rounded-lg px-3.5 py-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls
            tabIndex={0}
          >
            {step.kind === "agent" && !step.resultSchema ? (
              <Markdown isStreaming={false} look="quiet" text={output} />
            ) : (
              <pre className="font-mono text-xs leading-5 wrap-anywhere whitespace-pre-wrap text-muted-foreground">
                {output}
              </pre>
            )}
          </div>
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
