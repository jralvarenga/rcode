import { useQueries } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { useEffect, useRef, useState } from "react"

import {
  useAccountOf,
  usePullRequestAccounts,
} from "@/hooks/pull-requests/use-pull-request-inbox"
import { accountKeyOf } from "@/lib/pull-requests/accounts"
import type { InboxSection } from "@/lib/pull-requests/inbox"
import {
  preloadPullRequest,
  preloadPullRequests,
} from "@/lib/pull-requests/preload"
import { pullRequestInboxOptions } from "@/lib/pull-requests/queries"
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
  const { accounts } = usePullRequestAccounts()
  useEffect(() => {
    if (isFetching) return
    const open = sections
      .filter(({ id }) => id !== "closed")
      .flatMap(({ rows }) => rows)
      .slice(0, ROWS)
      .flatMap((pr) => {
        const account = accountKeyOf(accounts, pr.url)
        return account ? [{ ...pr, account }] : []
      })
    const stop = new AbortController()
    void preloadPullRequests(open, stop.signal)
    return () => stop.abort()
  }, [sections, isFetching, accounts])
}

/** For a link: reads its pull request when it's pointed at or focused. */
export function usePreloadOnPoint(pr: PullRequestSummary) {
  const account = useAccountOf(pr.url).account?.key
  const timer = useRef<number>(undefined)
  const cancel = () => window.clearTimeout(timer.current)
  const start = () => {
    cancel()
    if (!account) return
    timer.current = window.setTimeout(
      () => void preloadPullRequest({ ...pr, account }),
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

/** Keeps one inbox refresh per account running for sidebar stacks. */
export function usePreloadInbox(): void {
  const { accounts } = usePullRequestAccounts()
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), LAUNCH_MS)
    return () => window.clearTimeout(timer)
  }, [])
  useQueries({
    queries: accounts.map((account) => ({
      ...pullRequestInboxOptions(account),
      enabled: ready && isTauri(),
      notifyOnChangeProps: [],
    })),
  })
}
