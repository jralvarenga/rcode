import { cn } from "@repo/ui/lib/utils"
import {
  ArrowUpRight,
  CircleAlert,
  CircleCheck,
  CircleSlash,
  ShieldQuestionMark,
  Split,
} from "lucide-react"
import { Children, type MouseEvent, type ReactNode } from "react"

import { WorkingRing } from "@/components/working-ring"
import { useIsNew } from "@/contexts/chat/arrival-context"
import { formatDuration } from "@/lib/chat/activity"

interface BranchProps {
  title: string
  isWorking: boolean
  /** The twigs, each with a key. */
  children: ReactNode
}

/** Where work leaves the reply: a branch off it, with a twig for each one. */
export function Branch({ title, isWorking, children }: BranchProps) {
  const isNew = useIsNew()
  const twigs = Children.toArray(children)

  return (
    <div className="flex flex-col">
      <div className="flex h-6 items-center gap-2 text-sm text-muted-foreground">
        <Split aria-hidden="true" className="size-4 shrink-0 rotate-90" />
        <span className={cn(isWorking && "shimmer motion-reduce:shimmer-none")}>
          {title}
        </span>
      </div>
      <ul>
        {twigs.map((twig, index) => (
          <li
            className={cn(
              "relative pl-6",
              isNew && "animate-appear motion-reduce:animate-none"
            )}
            key={
              typeof twig === "object" && "key" in twig ? twig.key : undefined
            }
          >
            {/* The branch: a rounded elbow into each twig, and the line on. */}
            <span
              aria-hidden="true"
              className="absolute top-0 left-2 h-4 w-[18px] rounded-bl-md border-b border-l border-border"
            />
            {index < twigs.length - 1 && (
              <span
                aria-hidden="true"
                className="absolute top-0 bottom-0 left-2 border-l border-border"
              />
            )}
            {twig}
          </li>
        ))}
      </ul>
    </div>
  )
}

export type TwigState = "running" | "waiting" | "done" | "failed" | "stopped"

interface TwigProps {
  id: string
  title: string
  /** Who does it, after the title. */
  agent?: ReactNode
  state: TwigState
  /** What it's doing now, or what it found. */
  line?: string
  elapsed?: number
  isDisabled?: boolean
  onOpen: (event: MouseEvent) => void
}

/** One piece of work of a branch, which opens in a tab. */
export function Twig({
  id,
  title,
  agent,
  state,
  line,
  elapsed,
  isDisabled,
  onOpen,
}: TwigProps) {
  const isRunning = state === "running"
  return (
    <button
      className="group/twig flex w-full min-w-0 cursor-default flex-col gap-0.5 rounded-lg px-2 py-1.5 text-left transition-colors duration-100 outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none motion-reduce:transition-none"
      data-subagent={id}
      disabled={isDisabled}
      onClick={onOpen}
      title={`Open ${title} in a new tab`}
      type="button"
    >
      <span className="flex w-full min-w-0 items-center gap-2 text-sm">
        <TwigMark state={state} />
        <span className="min-w-0 truncate font-medium text-foreground">
          {title}
        </span>
        {agent && (
          <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
            {agent}
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-1.5 text-muted-foreground">
          {elapsed !== undefined && (!isRunning || elapsed >= 3000) && (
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
            state === "waiting" && "text-question",
            state === "failed" && "text-destructive"
          )}
        >
          {line}
        </span>
      )}
    </button>
  )
}

function TwigMark({ state }: Pick<TwigProps, "state">) {
  switch (state) {
    case "running":
      return <WorkingRing className="shrink-0" />
    case "waiting":
      return (
        <ShieldQuestionMark
          aria-label="Waiting for you"
          className="size-4 shrink-0 text-question"
          role="img"
        />
      )
    case "failed":
      return (
        <CircleAlert
          aria-label="Failed"
          className="size-4 shrink-0 text-destructive"
          role="img"
        />
      )
    case "stopped":
      return (
        <CircleSlash
          aria-label="Stopped"
          className="size-4 shrink-0 text-muted-foreground"
          role="img"
        />
      )
    case "done":
      return (
        <CircleCheck
          aria-label="Done"
          className="size-4 shrink-0 text-muted-foreground"
          role="img"
        />
      )
  }
}
