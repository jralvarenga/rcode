import {
  pullRequestDetailOptions,
  pullRequestDiffOptions,
} from "@/lib/pull-requests/queries"
import { queryClient } from "@/lib/query-client"
import type { PullRequestSummary } from "@/models/pull-request"

/** How many are read at the same time in the background. */
const AT_ONCE = 3

/** A listed pull request, with the key of the account that reads it. */
type Listed = Pick<PullRequestSummary, "url" | "updatedAt"> & {
  account: string
}

/** Reads a pull request before it's opened, unless nothing changed in it. */
export async function preloadPullRequest(pr: Listed): Promise<void> {
  const options = pullRequestDetailOptions(pr.url, pr.account)
  const known = queryClient.getQueryData(options.queryKey)
  if (known && known.updatedAt >= pr.updatedAt) return
  await queryClient.prefetchQuery({ ...options, staleTime: 0 })
}

/** Reads several, a few at a time and in order, until told to stop. */
export async function preloadPullRequests(
  prs: readonly Listed[],
  signal: AbortSignal
): Promise<void> {
  const waiting = [...prs]
  const work = async () => {
    while (!signal.aborted) {
      const next = waiting.shift()
      if (!next) return
      await preloadPullRequest(next)
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, work))
}

export function preloadDiff(
  url: string,
  headSha: string,
  account: string
): void {
  void queryClient.prefetchQuery(pullRequestDiffOptions(url, headSha, account))
}
