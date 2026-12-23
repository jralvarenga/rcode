import { useEffect, useRef } from "react"

import { useGithubAccountKey } from "@/hooks/pull-requests/use-pull-request-inbox"
import type { InboxSection } from "@/lib/pull-requests/inbox"
import {
  preloadPullRequest,
  preloadPullRequests,
} from "@/lib/pull-requests/preload"
import { pullRequestInboxOptions } from "@/lib/pull-requests/queries"
import { queryClient } from "@/lib/query-client"
import type { PullRequestSummary } from "@/models/pull-request"

/** How many of the open ones are read before anyone points at them. */
const ROWS = 12
/** Long enough that a pointer passing over the list reads nothing. */
const POINTED_MS = 60
/** Lets the window draw and the chats come back first. */
const LAUNCH_MS = 1500

/** Reads the first open pull requests of the list once it's up to date. */
export function usePreloadRows(
  sections: InboxSection[],
  isFetching: boolean
): void {
  const account = useGithubAccountKey()
  useEffect(() => {
    if (isFetching || !account) return
    const open = sections
      .filter(({ id }) => id !== "closed")
      .flatMap(({ rows }) => rows)
      .slice(0, ROWS)
    const stop = new AbortController()
    void preloadPullRequests(open, account, stop.signal)
    return () => stop.abort()
  }, [sections, isFetching, account])
}

/** For a link: reads its pull request when it's pointed at or focused. */
export function usePreloadOnPoint(pr: PullRequestSummary) {
  const account = useGithubAccountKey()
  const timer = useRef<number>(undefined)
  const cancel = () => window.clearTimeout(timer.current)
  const start = () => {
    cancel()
    if (!account) return
    timer.current = window.setTimeout(
      () => void preloadPullRequest(pr, account),
      POINTED_MS
    )
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: cancel pending work when the account changes
  useEffect(() => () => window.clearTimeout(timer.current), [account])
  return {
    onPointerEnter: start,
    onPointerLeave: cancel,
    onFocus: start,
    onBlur: cancel,
  }
}

/** Reads the list shortly after launch, so the page opens with it. */
export function usePreloadInbox(): void {
  const key = useGithubAccountKey()
  useEffect(() => {
    if (!key) return
    const timer = window.setTimeout(
      () => void queryClient.prefetchQuery(pullRequestInboxOptions(key)),
      LAUNCH_MS
    )
    return () => window.clearTimeout(timer)
  }, [key])
}
