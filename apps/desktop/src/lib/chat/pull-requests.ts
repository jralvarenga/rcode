import { queryOptions } from "@tanstack/react-query"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import { queryClient } from "@/lib/query-client"
import { mergeableSchema } from "@/models/pull-request"

const pullRequestSchema = z.object({
  wanted: z.string(),
  number: z.number(),
  title: z.string(),
  url: z.string(),
  baseRef: z.string().nullish(),
  headRef: z.string(),
  headSha: z.string(),
  mergeable: mergeableSchema,
  /** Whether the GitHub account signed in here opened it. */
  isMine: z.boolean(),
  state: z.enum(["open", "draft", "merged", "closed"]),
  /** When it was merged or closed. */
  closedAt: z.string().nullish(),
})

export type PullRequest = z.infer<typeof pullRequestSchema>
export type PullRequestState = PullRequest["state"]

const FRESH_FOR_MS = 60_000
const REFRESH_MS = 5 * 60_000
/** GitHub works out whether it has conflicts only once someone asks. */
const CONFLICT_CHECK_MS = 30_000

/** What is asked for in the same moment, by folder, goes in one request. */
const waiting = new Map<
  string | undefined,
  { wanted: Set<string>; found: Promise<PullRequest[]> }
>()

function fetchPullRequest(
  folder: string | undefined,
  wanted: string,
  account: string | undefined
): Promise<PullRequest | null> {
  const key = JSON.stringify([folder, account])
  let batch = waiting.get(key)
  if (!batch) {
    const all = new Set<string>()
    const found = new Promise((resolve) => setTimeout(resolve, 20)).then(() => {
      waiting.delete(key)
      const args = { folder, wanted: [...all] }
      return callDesktop("pull_requests", args, z.array(pullRequestSchema))
    })
    batch = { wanted: all, found }
    waiting.set(key, batch)
  }
  batch.wanted.add(wanted)
  return batch.found.then(
    (found) =>
      found.find((pullRequest) => pullRequest.wanted === wanted) ?? null
  )
}

/**
 * The pull request of a branch or a number (`#17`) in a folder's repository,
 * or of a link, which needs no folder, with how it stands.
 */
export function pullRequestOptions(
  folder: string | undefined,
  wanted: string,
  account?: string
) {
  return queryOptions({
    queryKey: ["pull-request", folder ?? "", wanted, account],
    queryFn: () => fetchPullRequest(folder, wanted, account),
    staleTime: FRESH_FOR_MS,
    refetchInterval: ({ state: { data } }) =>
      (data?.state === "open" || data?.state === "draft") &&
      data.mergeable === "unknown"
        ? CONFLICT_CHECK_MS
        : REFRESH_MS,
  })
}

/** Whether a query is one of `pullRequestOptions`. */
export function isPullRequestKey([name]: readonly unknown[]): boolean {
  return name === "pull-request"
}

/** Asks again, after something was done that can change them. */
export function refreshPullRequests(folder?: string): void {
  void queryClient.invalidateQueries({ queryKey: ["pull-request", ""] })
  if (folder) {
    void queryClient.invalidateQueries({ queryKey: ["pull-request", folder] })
  }
}
