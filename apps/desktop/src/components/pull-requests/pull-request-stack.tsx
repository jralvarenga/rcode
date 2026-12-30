import { cn } from "@repo/ui/lib/utils"
import { Layers } from "lucide-react"
import { StackActionButtons } from "@/components/pull-requests/stack-action-buttons"
import {
  RailBranch,
  RailRow,
  StackRail,
} from "@/components/pull-requests/stack-rail"
import { ChecksMark } from "@/components/pull-requests/status-marks"
import { PullRequestIcon } from "@/components/sidebar/pull-request-icon"
import { formatNumber, hostOf } from "@/lib/pull-requests/hosts"
import type { StackPlace } from "@/lib/pull-requests/inbox"
import type {
  PullRequestDetail,
  PullRequestPreview,
  PullRequestSummary,
} from "@/models/pull-request"

interface Props {
  pr: PullRequestPreview
  /** What it sits on, once it's read. */
  detail: PullRequestDetail | undefined
  stack: StackPlace | undefined
  /** Opens another pull request of the stack here. */
  onOpen: (url: string) => void
}

const reviewWords: Record<string, string> = {
  approved: "Approved",
  changes_requested: "Changes requested",
  review_required: "Needs review",
}

/**
 * The stack it's part of, base first, with the actions on all of it. Nothing
 * for a pull request that isn't in one.
 */
export function PullRequestStack({ pr, detail, stack, onOpen }: Props) {
  const stackedOn = detail?.stackedOn
  if (!stack && !stackedOn) return null
  const members = stack?.members ?? (stackedOn ? [stackedOn, pr] : [])
  const trunk = detail ? (detail.trunk ?? pr.baseRef) : undefined
  const base = stack?.members[0]?.baseRef
  const isOpen = pr.state === "open" || pr.state === "draft"

  return (
    <section
      aria-label="Stack"
      className="animate-appear rounded-xl border bg-card motion-reduce:animate-none"
    >
      <header className="flex min-h-11 flex-wrap items-center gap-x-2 border-b py-1.5 pr-2 pl-3">
        <Layers
          aria-hidden="true"
          className="mr-1 size-4 shrink-0 text-nav-prs"
        />
        <h3 className="text-sm font-medium">Stack</h3>
        <span className="text-sm text-muted-foreground tabular-nums">
          {stack ? `${stack.position} of ${stack.total}` : "2 of 2"}
        </span>
        {isOpen && <StackActionButtons className="ml-auto" url={pr.url} />}
      </header>
      <StackRail className="p-1" label="Pull requests of the stack">
        {trunk && <RailBranch className="h-9" name={trunk} />}
        {base && base !== trunk && <RailBranch className="h-9" name={base} />}
        {members.map((member) => (
          <Member
            isCurrent={member.url.toLowerCase() === pr.url.toLowerCase()}
            key={member.url}
            member={member}
            onOpen={onOpen}
          />
        ))}
      </StackRail>
    </section>
  )
}

/** The one below it is read with less than those of the list. */
type StackMember = Pick<
  PullRequestSummary,
  "url" | "number" | "title" | "state"
> &
  Partial<PullRequestSummary>

interface MemberProps {
  member: StackMember
  isCurrent: boolean
  onOpen: (url: string) => void
}

function Member({ member, isCurrent, onOpen }: MemberProps) {
  const { url, title, state, mergeable, checks, additions, deletions } = member
  const review = member.reviewDecision
    ? reviewWords[member.reviewDecision]
    : undefined
  return (
    <RailRow
      className={cn(
        "h-9",
        !isCurrent &&
          "transition-colors duration-150 hover:bg-muted/40 motion-reduce:transition-none"
      )}
      icon={<PullRequestIcon mergeable={mergeable} state={state} />}
      isCurrent={isCurrent}
    >
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        {isCurrent ? (
          <span className="min-w-0 truncate font-medium" title={title}>
            {title}
          </span>
        ) : (
          <button
            // The whole row opens it.
            className="min-w-0 truncate text-left outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-3 focus-visible:after:ring-ring/50"
            onClick={() => onOpen(url)}
            title={title}
            type="button"
          >
            {title}
          </button>
        )}
        <span className="shrink-0 text-muted-foreground">
          {formatNumber(hostOf(url), member.number)}
        </span>
      </span>
      <span className="hidden shrink-0 text-xs text-muted-foreground @[560px]:inline">
        {review}
      </span>
      {typeof additions === "number" && typeof deletions === "number" && (
        <span className="hidden shrink-0 font-mono text-xs tabular-nums @[560px]:inline">
          <span className="text-success">+{additions}</span>{" "}
          <span className="text-destructive">−{deletions}</span>
        </span>
      )}
      {checks && <ChecksMark checks={checks} />}
    </RailRow>
  )
}
