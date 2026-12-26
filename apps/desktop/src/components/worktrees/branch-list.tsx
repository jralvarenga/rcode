import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import { cn } from "@repo/ui/lib/utils"
import { useQueries } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { isTauri } from "@tauri-apps/api/core"

import { PullRequestIcon } from "@/components/sidebar/pull-request-icon"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useGithubAccountKey } from "@/hooks/pull-requests/use-pull-request-inbox"
import { pullRequestOptions } from "@/lib/chat/pull-requests"
import { hasConflicts } from "@/lib/pull-requests/conflicts"
import { pullRequestLink } from "@/lib/pull-requests/links"
import { formatRelativeTime } from "@/lib/utils"
import type { WorktreeBranch } from "@/models/worktree"

interface Props {
  /** The worktree they are in. */
  folder: string
  branches: readonly WorktreeBranch[]
  /** The one being checked out. */
  pending: string | undefined
  isDisabled: boolean
  onCheckout: (name: string) => void
}

/** The branches of a worktree. A click on one checks it out there. */
export function BranchList({
  folder,
  branches,
  pending,
  isDisabled,
  onCheckout,
}: Props) {
  const account = useGithubAccountKey()
  const { linkClick } = useTabActions()
  const answers = useQueries({
    queries: branches.map(({ name }) => ({
      ...pullRequestOptions(folder, name, account),
      enabled: isTauri() && Boolean(account),
    })),
  })
  return (
    <ul aria-label="Branches" className="flex flex-col">
      {branches.map(({ name, isCurrent, committedAt }, index) => {
        const pullRequest = answers[index]?.data
        const isPending = pending === name
        return (
          <li
            className="group/branch flex min-w-0 items-center rounded-lg pr-2 focus-within:bg-muted/50 hover:bg-muted/50"
            key={name}
          >
            <Button
              aria-current={isCurrent}
              className={cn(
                "min-w-0 flex-1 justify-start gap-2.5 px-2 font-mono font-normal hover:bg-transparent disabled:opacity-100 dark:hover:bg-transparent",
                "h-9",
                !isCurrent && "text-muted-foreground hover:text-foreground"
              )}
              disabled={isCurrent || isDisabled || pending !== undefined}
              onClick={() => onCheckout(name)}
              title={isCurrent ? name : `Check out ${name}`}
              variant="ghost"
            >
              <span className="flex size-4 shrink-0 items-center justify-center">
                {isPending ? (
                  <Spinner className="size-3.5" />
                ) : (
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-2 rounded-full border-[1.5px]",
                      isCurrent
                        ? "border-foreground bg-foreground"
                        : "border-muted-foreground/60"
                    )}
                  />
                )}
              </span>
              <span className="truncate">{name}</span>
              {isCurrent && <span className="sr-only">, checked out</span>}
            </Button>
            {pullRequest && (
              <Link
                {...pullRequestLink(pullRequest.url)}
                className="flex h-7 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                onClick={linkClick(pullRequest.url)}
                title={`${pullRequest.title}${hasConflicts(pullRequest) ? "\nMerge conflicts" : ""}`}
              >
                <PullRequestIcon
                  mergeable={pullRequest.mergeable}
                  state={pullRequest.state}
                />
                <span className="tabular-nums">#{pullRequest.number}</span>
                <span className="sr-only">{pullRequest.title}</span>
              </Link>
            )}
            {committedAt !== null && (
              <time
                className="w-10 shrink-0 text-right font-mono text-xs text-muted-foreground"
                dateTime={new Date(committedAt).toISOString()}
                title="Last commit"
              >
                {formatRelativeTime(new Date(committedAt))}
              </time>
            )}
          </li>
        )
      })}
    </ul>
  )
}
