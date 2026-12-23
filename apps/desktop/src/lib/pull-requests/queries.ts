import { queryOptions } from "@tanstack/react-query"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import { queryClient } from "@/lib/query-client"
import {
  type PullRequestChange,
  pullRequestChoicesSchema,
  pullRequestDetailSchema,
  pullRequestInboxSchema,
} from "@/models/pull-request"

const FRESH_FOR_MS = 60_000
const REFRESH_MS = 5 * 60_000
/** GitHub works out whether it can merge only once someone asks. */
const MERGE_CHECK_MS = 4000

/** The account's pull requests and the ones waiting for its review. */
export function pullRequestInboxOptions(account: string | undefined) {
  return queryOptions({
    queryKey: ["pull-request-inbox", account],
    queryFn: () =>
      callDesktop("pull_request_inbox", {}, pullRequestInboxSchema),
    staleTime: FRESH_FOR_MS,
    refetchInterval: REFRESH_MS,
    retry: 1,
  })
}

/** One pull request's conversation, checks, commits and files. */
export function pullRequestDetailOptions(url: string) {
  return queryOptions({
    queryKey: ["pull-request-detail", url],
    queryFn: () =>
      callDesktop("pull_request_detail", { url }, pullRequestDetailSchema),
    staleTime: FRESH_FOR_MS,
    refetchInterval: ({ state: { data } }) =>
      data?.state === "open" && data.merging.status === "unknown"
        ? MERGE_CHECK_MS
        : REFRESH_MS,
    retry: 1,
  })
}

/**
 * Its whole diff. It changes only with a new commit, so it's keyed by the
 * head commit and never read again for the same one.
 */
export function pullRequestDiffOptions(url: string, headSha: string) {
  return queryOptions({
    queryKey: ["pull-request-diff", url, headSha],
    queryFn: () => callDesktop("pull_request_diff", { url }, z.string()),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 10 * 60_000,
    retry: 1,
  })
}

/** The people and labels to choose from, read when a picker opens. */
export function pullRequestChoicesOptions(url: string) {
  return queryOptions({
    queryKey: ["pull-request-choices", url.split("/pull/")[0]],
    queryFn: () =>
      callDesktop("pull_request_choices", { url }, pullRequestChoicesSchema),
    staleTime: REFRESH_MS,
    retry: 1,
  })
}

/** Reads it again now, with how it stands in the lists and chats. */
export async function refreshPullRequest(url: string): Promise<void> {
  void queryClient.invalidateQueries({ queryKey: ["pull-request-inbox"] })
  void queryClient.invalidateQueries({ queryKey: ["pull-request"] })
  await queryClient.invalidateQueries({
    queryKey: pullRequestDetailOptions(url).queryKey,
  })
}

/** Changes it on GitHub, then reads it again so the page shows what's there. */
export async function changePullRequest(
  url: string,
  change: PullRequestChange
): Promise<void> {
  await callDesktop("pull_request_edit", { url, change }, z.null())
  const { queryKey } = pullRequestDetailOptions(url)
  if (change.kind === "body") {
    // The new text shows at once, even while GitHub is read again.
    await queryClient.cancelQueries({ queryKey })
    queryClient.setQueryData(
      queryKey,
      (pr) => pr && { ...pr, body: change.body }
    )
    void queryClient.invalidateQueries({ queryKey })
    return
  }
  if (["merge", "draft", "close"].includes(change.kind)) {
    // The list and the chats linked to it show how it stands too.
    await refreshPullRequest(url)
    return
  }
  await queryClient.invalidateQueries({ queryKey })
}
