import { Button } from "@repo/ui/components/button"
import { Skeleton } from "@repo/ui/components/skeleton"
import { cn } from "@repo/ui/lib/utils"

import { PersonAvatar } from "@/components/pull-requests/person-avatar"
import { formatNumber, hostOf } from "@/lib/pull-requests/hosts"
import type { StackPlace } from "@/lib/pull-requests/inbox"
import { formatRelativeTime } from "@/lib/utils"
import type {
  PullRequestDetail,
  PullRequestPreview,
} from "@/models/pull-request"

interface Props {
  pr: PullRequestPreview
  /** What it sits on, once it's read. */
  detail: PullRequestDetail | undefined
  stack: StackPlace | undefined
  /** Opens another pull request of the stack here. */
  onOpen: (url: string) => void
}

const stateWords: Record<PullRequestPreview["state"], string> = {
  open: "Open",
  draft: "Draft",
  merged: "Merged",
  closed: "Closed",
}

/** Shows the stack base first and marks the pull request being viewed. */
export function PullRequestStack({ pr, detail, stack, onOpen }: Props) {
  const trunk = detail ? (detail.trunk ?? pr.baseRef) : undefined
  const stackedOn = detail?.stackedOn
  const members = stack?.members ?? (stackedOn ? [stackedOn, pr] : [pr])
  const base = stack?.members[0]?.baseRef ?? pr.baseRef
  const looseBase = trunk && base !== trunk && (stack || !stackedOn)

  return (
    <ol className="relative flex flex-col before:absolute before:inset-y-5 before:left-[17px] before:w-0.5 before:rounded-full before:bg-primary/50">
      <Item>
        {trunk ? (
          <span className="font-mono text-sm">
            {trunk}
            <span className="font-sans text-muted-foreground"> (trunk)</span>
          </span>
        ) : (
          <Skeleton className="h-4 w-28" />
        )}
      </Item>
      {looseBase ? (
        <Item>
          <span className="font-mono text-sm">{base}</span>
        </Item>
      ) : null}
      {members.map((member) => {
        const isCurrent = member.url.toLowerCase() === pr.url.toLowerCase()
        const entry = isCurrent ? pr : member
        const title = (
          <span className="min-w-0 flex-1 truncate" title={entry.title}>
            <span className="text-muted-foreground">
              {formatNumber(hostOf(entry.url), entry.number)}
            </span>{" "}
            {entry.title}
          </span>
        )
        return (
          <Item isCurrent={isCurrent} key={entry.url}>
            {isCurrent ? (
              <>
                <PersonAvatar person={pr.author} />
                {title}
              </>
            ) : (
              <Button
                className="-my-1 h-auto min-w-0 flex-1 justify-start px-0 py-1 text-left font-normal hover:bg-transparent hover:underline dark:hover:bg-transparent"
                onClick={() => onOpen(entry.url)}
                variant="ghost"
              >
                {title}
              </Button>
            )}
            <StatePill state={entry.state} />
            <span className="w-8 shrink-0 text-right font-mono text-xs text-muted-foreground tabular-nums">
              {isCurrent && formatRelativeTime(pr.createdAt, new Date())}
            </span>
          </Item>
        )
      })}
    </ol>
  )
}

function Item({
  isCurrent = false,
  children,
}: {
  isCurrent?: boolean
  children: React.ReactNode
}) {
  return (
    <li
      aria-current={isCurrent ? "true" : undefined}
      className={cn(
        "relative flex min-h-10 items-center gap-2 rounded-lg py-1.5 pr-3 pl-9 text-sm",
        isCurrent && "bg-muted/60"
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "absolute top-1/2 left-3 size-3 -translate-y-1/2 rounded-full border-2 border-primary",
          isCurrent ? "bg-primary" : "bg-background"
        )}
      />
      {children}
    </li>
  )
}

function StatePill({ state }: { state: PullRequestPreview["state"] }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-md px-1.5 py-0.5 text-xs font-medium",
        state === "open" && "bg-success/12 text-success",
        state === "merged" && "bg-nav-prs/12 text-nav-prs",
        state === "closed" && "bg-destructive/12 text-destructive",
        state === "draft" && "bg-background text-muted-foreground"
      )}
    >
      {stateWords[state]}
    </span>
  )
}
