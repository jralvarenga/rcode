import { cn } from "@repo/ui/lib/utils"
import {
  Ban,
  Check,
  Circle,
  CircleDashed,
  CircleMinus,
  GitMerge,
  MessageSquare,
  X,
} from "lucide-react"

import { WorkingRing } from "@/components/working-ring"
import type { StepTone } from "@/lib/pull-requests/readiness"
import type { PullRequestCheck } from "@/models/pull-request"

const toneStyles: Record<StepTone, string> = {
  done: "bg-success text-background",
  waiting: "text-working",
  blocked: "bg-destructive text-background",
  none: "text-muted-foreground",
}

/** A disc for how a step toward merging stands. */
export function StepIcon({
  tone,
  icon = "step",
}: {
  tone: StepTone
  icon?: "step" | "merge"
}) {
  return (
    <span
      className={cn(
        "flex size-5 shrink-0 items-center justify-center rounded-full transition-colors duration-250 ease-panel motion-reduce:transition-none",
        toneStyles[tone]
      )}
    >
      {tone === "done" ? (
        icon === "merge" ? (
          <GitMerge aria-hidden="true" className="size-3" strokeWidth={2.5} />
        ) : (
          <Check aria-hidden="true" className="size-3" strokeWidth={3} />
        )
      ) : tone === "blocked" ? (
        <X aria-hidden="true" className="size-3" strokeWidth={3} />
      ) : tone === "waiting" ? (
        <WorkingRing className="size-5" />
      ) : icon === "merge" ? (
        <GitMerge aria-hidden="true" className="size-3.5" />
      ) : (
        <Circle aria-hidden="true" className="size-4" strokeDasharray="3 3" />
      )}
    </span>
  )
}

export function ReviewStateIcon({ state }: { state: string | null }) {
  if (state === "approved") return <StepIcon tone="done" />
  if (state === "changes_requested") return <StepIcon tone="blocked" />
  if (state === "requested") return <StepIcon tone="none" />
  return (
    <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
      <MessageSquare aria-hidden="true" className="size-3" />
    </span>
  )
}

const reviewerWords: Record<string, string> = {
  approved: "Approved",
  changes_requested: "Asked for changes",
  commented: "Commented",
  dismissed: "Review dismissed",
  requested: "Waiting for the review",
  passed: "Its check passed",
  failed: "Its check failed",
  running: "Reviewing",
  queued: "Waiting to review",
}

/** How one reviewer stands, as a plain mark named on hover. */
export function ReviewerIcon({ state }: { state: string }) {
  const label = reviewerWords[state] ?? state
  const props = { "aria-label": label, role: "img" } as const
  return (
    <span className="flex" title={label}>
      {state === "approved" || state === "passed" ? (
        <Check {...props} className="size-4 text-success" />
      ) : state === "changes_requested" || state === "failed" ? (
        <X {...props} className="size-4 text-destructive" />
      ) : state === "running" ? (
        <span {...props}>
          <WorkingRing className="size-4" />
        </span>
      ) : state === "requested" || state === "queued" ? (
        <CircleDashed {...props} className="size-4 text-muted-foreground" />
      ) : (
        <MessageSquare {...props} className="size-4 text-muted-foreground" />
      )}
    </span>
  )
}

export function CheckIcon({ status }: { status: PullRequestCheck["status"] }) {
  const className = "size-4 shrink-0"
  switch (status) {
    case "passed":
      return (
        <Check
          aria-label="Passed"
          className={cn(className, "text-success")}
          role="img"
        />
      )
    case "failed":
      return (
        <X
          aria-label="Failed"
          className={cn(className, "text-destructive")}
          role="img"
        />
      )
    case "running":
      return (
        <span aria-label="Running" className="flex" role="img">
          <WorkingRing className={className} />
        </span>
      )
    case "queued":
      return (
        <CircleDashed
          aria-label="Queued"
          className={cn(className, "text-muted-foreground")}
          role="img"
        />
      )
    case "cancelled":
      return (
        <Ban
          aria-label="Cancelled"
          className={cn(className, "text-muted-foreground")}
          role="img"
        />
      )
    default:
      return (
        <CircleMinus
          aria-label="Skipped"
          className={cn(className, "text-muted-foreground")}
          role="img"
        />
      )
  }
}
