import { queryOptions } from "@tanstack/react-query"
import { z } from "zod"
import { isSamePullRequest } from "@/lib/chat/pull-request-links"
import { callDesktop } from "@/lib/desktop"
import { keepInbox, readKeptInbox } from "@/lib/pull-requests/kept-inbox"
import { queryClient } from "@/lib/query-client"
import {
  type PullRequestChange,
  type PullRequestInbox,
  type PullRequestSummary,
  pullRequestChoicesSchema,
  pullRequestDetailSchema,
  pullRequestInboxSchema,
  pullRequestSummarySchema,
} from "@/models/pull-request"

const FRESH_FOR_MS = 60_000
const REFRESH_MS = 5 * 60_000
/** What was read stays, so going back to it never waits. */
const KEEP_MS = 60 * 60_000
/** GitHub works out whether it can merge only once someone asks. */
const MERGE_CHECK_MS = 4000

/**
 * The account's pull requests and the ones waiting for its review. The last
 * list read shows at once, also after a restart, while GitHub is asked again.
 */
export function pullRequestInboxOptions(account: string | undefined) {
  return queryOptions({
    queryKey: ["pull-request-inbox", account],
    queryFn: async () => {
      const inbox = await callDesktop(
        "pull_request_inbox",
        {},
        pullRequestInboxSchema
      )
      if (account && inbox.login.toLowerCase() !== account.toLowerCase()) {
        throw new Error(
          "The active GitHub account changed. Refresh GitHub accounts and try again."
        )
      }
      if (account) keepInbox(account, inbox)
      return inbox
    },
    initialData: () => readKeptInbox(account)?.inbox,
    initialDataUpdatedAt: () => readKeptInbox(account)?.readAt,
    staleTime: FRESH_FOR_MS,
    gcTime: KEEP_MS,
    refetchInterval: REFRESH_MS,
    retry: 1,
  })
}

/** One pull request's conversation, checks, commits and files. */
export function pullRequestDetailOptions(url: string, account?: string) {
  return queryOptions({
    queryKey: ["pull-request-detail", url, account],
    queryFn: () =>
      callDesktop("pull_request_detail", { url }, pullRequestDetailSchema),
    staleTime: FRESH_FOR_MS,
    refetchInterval: ({ state: { data } }) =>
      data?.state === "open" && data.merging.status === "unknown"
        ? MERGE_CHECK_MS
        : REFRESH_MS,
    gcTime: KEEP_MS,
    retry: 1,
  })
}

/** What the last lists read know about a pull request, if it's in one. */
export function findListed(
  url: string,
  account: string | undefined
): PullRequestSummary | undefined {
  if (!account) return undefined
  const inbox = queryClient.getQueryData(
    pullRequestInboxOptions(account).queryKey
  )
  return inbox && listedIn(inbox).find((pr) => isSamePullRequest(pr.url, url))
}

function listedIn(inbox: PullRequestInbox): PullRequestSummary[] {
  const { review, mine, assigned, watching, closed } = inbox
  return [...review, ...mine, ...assigned, ...watching, ...closed]
}

/** The same for one that isn't in a list, in half the time of the whole. */
export function pullRequestPreviewOptions(url: string, account?: string) {
  return queryOptions({
    queryKey: ["pull-request-preview", url, account],
    queryFn: () =>
      callDesktop("pull_request_preview", { url }, pullRequestSummarySchema),
    staleTime: FRESH_FOR_MS,
  })
}

/**
 * Its whole diff. It changes only with a new commit, so it's keyed by the
 * head commit and never read again for the same one.
 */
export function pullRequestDiffOptions(
  url: string,
  headSha: string,
  account?: string
) {
  return queryOptions({
    queryKey: ["pull-request-diff", url, headSha, account],
    queryFn: () => callDesktop("pull_request_diff", { url }, z.string()),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 10 * 60_000,
    retry: 1,
  })
}

/** The people and labels to choose from, read when a picker opens. */
export function pullRequestChoicesOptions(url: string, account?: string) {
  return queryOptions({
    queryKey: ["pull-request-choices", url.split("/pull/")[0], account],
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
    queryKey: ["pull-request-detail", url],
  })
}

/** Changes it on GitHub, then reads it again so the page shows what's there. */
export async function changePullRequest(
  url: string,
  change: PullRequestChange
): Promise<void> {
  await callDesktop("pull_request_edit", { url, change }, z.null())
  const queryKey = ["pull-request-detail", url]
  if (change.kind === "body") {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey }),
      queryClient.invalidateQueries({
        queryKey: ["pull-request-preview", url],
      }),
      queryClient.invalidateQueries({ queryKey: ["pull-request-inbox"] }),
    ])
    return
  }
  if (["merge", "draft", "close", "assignee"].includes(change.kind)) {
    // The list and the chats linked to it show how it stands too.
    await refreshPullRequest(url)
    return
  }
  await queryClient.invalidateQueries({ queryKey })
}
