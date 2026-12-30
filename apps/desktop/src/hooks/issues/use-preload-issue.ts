import { useEffect, useRef } from "react"

import { useIssueAccountOf } from "@/hooks/issues/use-issue-accounts"
import { issueAccountKey } from "@/lib/issues/accounts"
import { issueDetailOptions } from "@/lib/issues/queries"
import { queryClient } from "@/lib/query-client"

/** Long enough that a pointer passing over the list reads nothing. */
const POINTED_MS = 120

/** For a link: reads its issue when it's pointed at or focused. */
export function usePreloadIssue(url: string) {
  const { account } = useIssueAccountOf(url)
  const key = account && issueAccountKey(account)
  const timer = useRef<number>(undefined)
  const cancel = () => window.clearTimeout(timer.current)
  const start = () => {
    cancel()
    if (!key) return
    timer.current = window.setTimeout(() => {
      // Opening it says what went wrong, so this doesn't.
      void queryClient.prefetchQuery({
        ...issueDetailOptions(url, key),
        retry: false,
      })
    }, POINTED_MS)
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: cancel pending work when the account changes
  useEffect(() => () => window.clearTimeout(timer.current), [key])
  return {
    onPointerEnter: start,
    onPointerLeave: cancel,
    onFocus: start,
    onBlur: cancel,
  }
}
