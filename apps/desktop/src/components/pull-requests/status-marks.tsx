import { CircleCheck, CircleX, Clock, Minus, SquarePen } from "lucide-react"
import type { ReactNode } from "react"

import { WorkingRing } from "@/components/working-ring"
import type { PullRequestSummary } from "@/models/pull-request"

function None({ label }: { label: string }) {
  return (
    <Named label={label}>
      <Minus className="size-4 text-muted-foreground/60" />
    </Named>
  )
}

/** How its review is going. A draft doesn't wait for one yet. */
export function ReviewMark({ pr }: { pr: PullRequestSummary }) {
  if (pr.reviewDecision === "approved") {
    return (
      <Named label="Approved">
        <CircleCheck className="size-4 text-success" />
      </Named>
    )
  }
  if (pr.reviewDecision === "changes_requested") {
    return (
      <Named label="Changes requested">
        <CircleX className="size-4 text-destructive" />
      </Named>
    )
  }
  if (pr.state === "draft") {
    return (
      <Named label="Still a draft">
        <SquarePen className="size-4 text-muted-foreground" />
      </Named>
    )
  }
  if (pr.reviewDecision === "review_required" && pr.state === "open") {
    return (
      <Named label="Waiting for a review">
        <Clock className="size-4 text-muted-foreground" />
      </Named>
    )
  }
  return <None label="No review needed" />
}

/** How its checks are going, all together. */
export function ChecksMark({
  checks,
}: {
  checks: PullRequestSummary["checks"]
}) {
  if (checks === "passing") {
    return (
      <Named label="Checks passed">
        <CircleCheck className="size-4 text-success" />
      </Named>
    )
  }
  if (checks === "failing") {
    return (
      <Named label="Checks failed">
        <CircleX className="size-4 text-destructive" />
      </Named>
    )
  }
  if (checks === "pending") {
    return (
      <Named label="Checks running">
        <WorkingRing className="size-4" />
      </Named>
    )
  }
  return <None label="No checks" />
}

interface NamedProps {
  label: string
  children: ReactNode
}

/** An icon with its meaning in words. */
function Named({ label, children }: NamedProps) {
  return (
    <span aria-label={label} className="flex" role="img" title={label}>
      {children}
    </span>
  )
}
