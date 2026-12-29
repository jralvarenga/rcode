import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"

import { useIssueAccountOf } from "@/hooks/issues/use-issue-accounts"
import { issueAccountKey } from "@/lib/issues/accounts"
import { findListedIssue, issueDetailOptions } from "@/lib/issues/queries"
import type { IssueSummary } from "@/models/issue"

/**
 * An issue's title and state, for what only names it: from the lists, or from
 * its tracker when they don't have it.
 */
export function useKnownIssue(
  url: string | undefined
): IssueSummary | undefined {
  const { account } = useIssueAccountOf(url)
  const listed = url ? findListedIssue(url, account) : undefined
  const { data } = useQuery({
    ...issueDetailOptions(url ?? "", account && issueAccountKey(account)),
    enabled: isTauri() && Boolean(url && account) && !listed,
    // Its page asks again. A name can wait.
    refetchInterval: false,
  })
  return data ?? listed
}
