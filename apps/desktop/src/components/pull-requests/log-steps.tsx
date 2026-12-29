import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible"
import { cn } from "@repo/ui/lib/utils"
import { ChevronRight, X } from "lucide-react"
import { useCallback, useMemo } from "react"

import {
  type LogLine,
  type LogStep,
  readLogSteps,
} from "@/lib/pull-requests/log-steps"

const tones: Record<NonNullable<LogLine["tone"]>, string> = {
  error: "bg-destructive/6 text-destructive",
  warning: "text-warning",
  quiet: "text-muted-foreground",
  heading: "font-medium text-foreground",
}

interface Props {
  log: string
  /** Whether earlier lines were left out. */
  isCut: boolean
}

/** A CI log by its steps. The one that failed is open, at its first error. */
export function LogSteps({ log, isCut }: Props) {
  const steps = useMemo(() => readLogSteps(log), [log])
  const hasFailed = steps.some((step) => step.hasFailed)
  const showError = useCallback((node: HTMLDivElement | null) => {
    if (!node) return
    const line = node.querySelector("[data-tone=error]")
    if (!line) {
      node.scrollTop = node.scrollHeight
      return
    }
    const offset =
      line.getBoundingClientRect().top - node.getBoundingClientRect().top
    node.scrollTop += offset - node.clientHeight / 3
  }, [])

  return (
    <div
      className="min-h-0 flex-1 scroll-fade overflow-y-auto py-2"
      ref={showError}
    >
      {isCut ? (
        <p className="px-6 py-1.5 text-muted-foreground">
          Earlier lines were left out
        </p>
      ) : null}
      {steps.map((step, index) => (
        <Step
          // Without a failed step, the last one says the most.
          isOpen={hasFailed ? step.hasFailed : index === steps.length - 1}
          // biome-ignore lint/suspicious/noArrayIndexKey: a log never changes
          key={index}
          step={step}
        />
      ))}
    </div>
  )
}

function Step({ step, isOpen }: { step: LogStep; isOpen: boolean }) {
  const { title, lines, hasFailed } = step
  if (!title) return <Lines lines={lines} />
  return (
    <Collapsible defaultOpen={isOpen}>
      <CollapsibleTrigger
        className="group/step flex h-9 w-full items-center gap-2.5 px-6 text-left text-muted-foreground outline-none hover:text-foreground focus-visible:bg-muted disabled:pointer-events-none data-open:text-foreground"
        disabled={!lines.length}
      >
        <ChevronRight
          aria-hidden="true"
          className={cn(
            "size-3.5 shrink-0 transition-transform duration-200 ease-panel group-data-open/step:rotate-90 motion-reduce:transition-none",
            !lines.length && "opacity-0"
          )}
        />
        <span
          className={cn(
            "min-w-0 flex-1 truncate font-mono text-[13px]",
            hasFailed && "font-medium text-foreground"
          )}
          title={title}
        >
          {title}
        </span>
        {hasFailed ? (
          <span className="flex shrink-0 items-center gap-1 text-destructive">
            <X aria-hidden="true" className="size-3.5" />
            Failed
          </span>
        ) : null}
      </CollapsibleTrigger>
      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 ease-panel data-ending-style:h-0 data-starting-style:h-0 motion-reduce:transition-none">
        <Lines lines={lines} />
      </CollapsibleContent>
    </Collapsible>
  )
}

function Lines({ lines }: { lines: readonly LogLine[] }) {
  return (
    <pre className="pt-1 pb-4 font-mono text-[13px]/6 wrap-anywhere whitespace-pre-wrap text-foreground/80 select-text">
      {lines.map(({ text, tone }, index) => (
        <span
          className={cn("block min-h-6 pr-6 pl-12", tone && tones[tone])}
          data-tone={tone}
          // biome-ignore lint/suspicious/noArrayIndexKey: a log never changes
          key={index}
        >
          {text}
        </span>
      ))}
    </pre>
  )
}
