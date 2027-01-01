import type { Query } from "@tanstack/react-query"
import { queryOptions } from "@tanstack/react-query"
import { z } from "zod"
import {
  isSamePullRequest,
  readPullRequestUrl,
} from "@/lib/chat/pull-request-links"
import { sendCommentWithFiles } from "@/lib/comments/send"
import { callDesktop } from "@/lib/desktop"
import { whileFocused } from "@/lib/on-screen"
import { settlePictures } from "@/lib/pictures/pending"
import type { PullRequestAccount } from "@/lib/pull-requests/accounts"
import { hostName } from "@/lib/pull-requests/hosts"
import { keepInbox, readKeptInbox } from "@/lib/pull-requests/kept-inbox"
import {
  type PendingComment,
  type ReviewDraft,
  removePending,
} from "@/lib/pull-requests/review-drafts"
import { queryClient } from "@/lib/query-client"
import type { ChatAttachment } from "@/models/chat"
import {
  type CheckLog,
  checkLogSchema,
  type PullRequestChange,
  type PullRequestDetail,
  type PullRequestInbox,
  type PullRequestSummary,
  pullRequestChoicesSchema,
  pullRequestDetailSchema,
  pullRequestInboxSchema,
  pullRequestSummarySchema,
  type SentLineComment,
} from "@/models/pull-request"

const FRESH_FOR_MS = 60_000
const REFRESH_MS = 5 * 60_000
/** What was read stays, so going back to it never waits. */
const KEEP_MS = 60 * 60_000
/** Hosts work out whether it can merge only once someone asks. */
const MERGE_CHECK_MS = 4000
/** After this many reads it may never be known, so it asks less often. */
const QUICK_MERGE_CHECKS = 20
const SLOW_MERGE_CHECK_MS = 30_000
/** How long checks that run again take to show as queued. */
const RERUN_SHOWS_MS = 5000

/**
 * One account's pull requests and the ones waiting for its review. The last
 * list read shows at once, also after a restart, while the host is asked again.
 */
export function pullRequestInboxOptions(
  account: PullRequestAccount | undefined
) {
  return queryOptions({
    queryKey: ["pull-request-inbox", account?.key],
    queryFn: async () => {
      if (!account) throw new Error("No account to read pull requests with.")
      const { host, hostname } = account
      const inbox = await callDesktop(
        "pull_request_inbox",
        { host, hostname },
        pullRequestInboxSchema
      )
      const expected = account.login ?? undefined
      if (expected && inbox.login.toLowerCase() !== expected.toLowerCase()) {
        const name = hostName(host)
        throw new Error(
          `The ${name} account changed. Refresh ${name} accounts and try again.`
        )
      }
      keepInbox(account.key, inbox)
      return inbox
    },
    initialData: () => readKeptInbox(account?.key)?.inbox,
    initialDataUpdatedAt: () => readKeptInbox(account?.key)?.readAt,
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
    // Only the page shows it.
    refetchInterval: whileFocused(
      ({ state: { data, dataUpdateCount } }: Query<PullRequestDetail>) => {
        if (data?.state !== "open" || data.merging.status !== "unknown") {
          return REFRESH_MS
        }
        return dataUpdateCount < QUICK_MERGE_CHECKS
          ? MERGE_CHECK_MS
          : SLOW_MERGE_CHECK_MS
      }
    ),
    gcTime: KEEP_MS,
    retry: 1,
  })
}

/** What the last lists read know about a pull request, if it's in one. */
export function findListed(
  url: string,
  account: PullRequestAccount | undefined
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
    queryKey: ["pull-request-choices", repositoryOf(url), account],
    queryFn: () =>
      callDesktop("pull_request_choices", { url }, pullRequestChoicesSchema),
    staleTime: REFRESH_MS,
    retry: 1,
  })
}

/** The repository a pull request is in, with its host, to share its choices. */
function repositoryOf(url: string): string {
  const address = readPullRequestUrl(url)
  return address
    ? `${address.host}:${address.hostname}:${address.repository}`.toLowerCase()
    : url
}

/** Reads it again now, with how it stands in the lists and chats. */
export async function refreshPullRequest(url: string): Promise<void> {
  void queryClient.invalidateQueries({ queryKey: ["pull-request-inbox"] })
  void queryClient.invalidateQueries({ queryKey: ["pull-request"] })
  await queryClient.invalidateQueries({
    queryKey: ["pull-request-detail", url],
  })
}

/** Changes it on its host, without reading it again. */
async function sendChange(
  url: string,
  change: PullRequestChange
): Promise<void> {
  await callDesktop("pull_request_edit", { url, change }, z.null())
}

/**
 * Sends a review with its line comments. Where the host takes them one by one,
 * each leaves the draft once it's there, so a second try sends none twice.
 */
export async function sendReview(
  pr: PullRequestDetail,
  { body, verdict, comments }: ReviewDraft
): Promise<void> {
  const { url, headSha: commit, supports } = pr
  const together = supports.lineComments === "together"
  try {
    // All of its pictures go first, so nothing is sent without its own.
    const [said, ...bodies] = await Promise.all(
      [body.trim(), ...comments.map((comment) => comment.body)].map((text) =>
        settlePictures({ page: url }, text)
      )
    )
    const ready = comments.map((comment, index) => ({
      ...comment,
      body: bodies[index] ?? comment.body,
    }))
    const review = {
      kind: "review",
      verdict,
      body: said ?? "",
      commit,
    } as const
    if (!together) {
      for (const pending of ready) {
        const comment = toSent(pending)
        await sendChange(url, { kind: "lineComment", comment, commit })
        removePending(url, [pending.id])
      }
    }
    // Without anything else to say, the comments were the review.
    if (together || verdict !== "comment" || review.body) {
      const sent = together ? ready.map(toSent) : []
      await sendChange(url, { ...review, comments: sent })
    }
  } finally {
    void queryClient.invalidateQueries({
      queryKey: ["pull-request-detail", url],
    })
  }
}

/** Says something about all of it, with files when there are some. */
export async function commentOnPullRequest(
  url: string,
  body: string,
  files: readonly ChatAttachment[]
): Promise<void> {
  if (!files.length) return changePullRequest(url, { kind: "comment", body })
  try {
    await sendCommentWithFiles("pull_request_comment", url, body, files)
  } finally {
    // It can be there even when its answer was lost.
    await queryClient.invalidateQueries({
      queryKey: ["pull-request-detail", url],
    })
  }
}

function toSent({
  path,
  oldPath,
  body,
  start,
  end,
}: PendingComment): SentLineComment {
  return { path, oldPath, body, start, end }
}

/**
 * The logs of the failed checks of its head, or of the one named, cut to what
 * says why they failed. They're the CI's text: shown, never kept.
 */
export function readCheckLogs(
  url: string,
  check?: string,
  lines?: number
): Promise<CheckLog[]> {
  return callDesktop(
    "pull_request_check_logs",
    { url, check: check ?? null, lines: lines ?? null },
    z.array(checkLogSchema)
  )
}

/** Changes it on its host, then reads it again so the page shows what's there. */
export async function changePullRequest(
  url: string,
  change: PullRequestChange
): Promise<void> {
  await sendChange(url, change)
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
  if (change.kind === "viewed") {
    // Only that file changed, so the rest isn't read again for each one.
    queryClient.setQueryData<PullRequestDetail>(queryKey, (detail) =>
      detail
        ? {
            ...detail,
            files: detail.files.map((file) =>
              file.path === change.path
                ? { ...file, viewed: change.on ? "viewed" : "unviewed" }
                : file
            ),
          }
        : detail
    )
    return
  }
  if (change.kind === "rerun") {
    // The host takes a moment to queue them, so it's read once more then.
    await queryClient.invalidateQueries({ queryKey })
    setTimeout(() => void refreshPullRequest(url), RERUN_SHOWS_MS)
    return
  }
  if (
    ["merge", "draft", "close", "assignee", "autoMerge"].includes(change.kind)
  ) {
    // The list and the chats linked to it show how it stands too.
    await refreshPullRequest(url)
    return
  }
  await queryClient.invalidateQueries({ queryKey })
}
