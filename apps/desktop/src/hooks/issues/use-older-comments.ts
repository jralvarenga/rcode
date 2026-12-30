import { useInfiniteQuery } from "@tanstack/react-query"

import { useIssueAccountOf } from "@/hooks/issues/use-issue-accounts"
import { showError } from "@/lib/errors"
import { issueAccountKey } from "@/lib/issues/accounts"
import { olderCommentsOptions } from "@/lib/issues/queries"
import { mergeComments } from "@/lib/issues/timeline"
import type { IssueComment, IssueDetail } from "@/models/issue"

type OlderComments = {
  /** Every comment read so far, oldest first. */
  comments: IssueComment[]
  /** Whether the tracker has older ones still. */
  hasOlder: boolean
  isLoading: boolean
  load: () => Promise<void>
}

/** An issue's comments, with the older ones the person asked for. */
export function useOlderComments(issue: IssueDetail): OlderComments {
  const { account } = useIssueAccountOf(issue.url)
  const { data, isFetching, fetchNextPage } = useInfiniteQuery(
    olderCommentsOptions(issue, account && issueAccountKey(account))
  )
  const last = data?.pages.at(-1)
  return {
    comments: mergeComments(
      issue.comments,
      data?.pages.flatMap(({ comments }) => comments) ?? []
    ),
    hasOlder: (last ?? issue).olderComments !== null,
    isLoading: isFetching,
    load: async () => {
      const { error } = await fetchNextPage()
      if (error) showError(error, "Couldn’t read the older comments")
    },
  }
}
