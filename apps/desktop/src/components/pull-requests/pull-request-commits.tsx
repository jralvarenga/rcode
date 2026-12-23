import { Check, Copy } from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { PersonAvatar } from "@/components/pull-requests/person-avatar"
import { shortSha } from "@/lib/pull-requests/readiness"
import { formatRelativeTime } from "@/lib/utils"
import type { PullRequestDetail } from "@/models/pull-request"

interface Props {
  pr: PullRequestDetail
}

/** Its commits, the latest first. A commit's id copies on click. */
export function PullRequestCommits({ pr }: Props) {
  const [copied, setCopied] = useState("")
  const timer = useRef<number>(undefined)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const now = new Date()
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col divide-y divide-border/60 rounded-xl border border-border">
        {pr.commits.map((commit, index) => (
          <li
            className="flex animate-appear items-center gap-3 px-4 py-2.5 motion-reduce:animate-none"
            key={commit.sha}
            style={{
              ["--appear-delay" as string]: `${Math.min(index, 10) * 30}ms`,
            }}
          >
            <PersonAvatar person={commit.author} />
            <span
              className="min-w-0 flex-1 truncate text-sm"
              title={commit.headline}
            >
              {commit.headline}
            </span>
            <span className="hidden shrink-0 text-xs text-muted-foreground @[560px]:block">
              {commit.author.login}
            </span>
            <button
              aria-label={`Copy commit ${shortSha(commit.sha)}`}
              className="group/sha flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-xs text-muted-foreground transition-colors duration-100 outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
              onClick={async () => {
                if (
                  !(await navigator.clipboard?.writeText(commit.sha).then(
                    () => true,
                    () => false
                  ))
                )
                  return
                window.clearTimeout(timer.current)
                setCopied(commit.sha)
                timer.current = window.setTimeout(() => setCopied(""), 1200)
              }}
              type="button"
            >
              {shortSha(commit.sha)}
              {copied === commit.sha ? (
                <Check aria-hidden="true" className="size-3 text-success" />
              ) : (
                <Copy
                  aria-hidden="true"
                  className="size-3 opacity-0 transition-opacity group-hover/sha:opacity-100"
                />
              )}
            </button>
            <span className="w-8 shrink-0 text-right font-mono text-xs text-muted-foreground tabular-nums">
              {formatRelativeTime(commit.at, now)}
            </span>
          </li>
        ))}
      </ul>
      {pr.commitCount > pr.commits.length ? (
        <p className="text-xs text-muted-foreground">
          The latest {pr.commits.length} of {pr.commitCount} shown.
        </p>
      ) : null}
    </div>
  )
}
