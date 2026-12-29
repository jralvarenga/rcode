import { queryOptions } from "@tanstack/react-query"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import { issueAccountKey } from "@/lib/issues/accounts"
import {
  dropKeptIssueInbox,
  keepIssueInbox,
  readKeptIssueInbox,
} from "@/lib/issues/kept-inbox"
import { isSameIssue, readIssueUrl } from "@/lib/issues/links"
import { useProjectStore } from "@/lib/projects/store"
import { queryClient } from "@/lib/query-client"
import {
  type IssueAccount,
  type IssueChange,
  type IssueDetail,
  type IssueSummary,
  issueAccountSchema,
  issueChoicesSchema,
  issueDetailSchema,
  issueInboxSchema,
  issuePlacesSchema,
  type NewIssue,
  type TrackerForm,
  type TrackerId,
} from "@/models/issue"

const FRESH_FOR_MS = 60_000
const REFRESH_MS = 5 * 60_000
/** What was read stays, so going back to it never waits. */
const KEEP_MS = 60 * 60_000

/** The accounts rcode reads issues with. */
export const issueAccountsOptions = queryOptions({
  queryKey: ["issue-accounts"],
  queryFn: () => callDesktop("issue_trackers", {}, z.array(issueAccountSchema)),
  staleTime: FRESH_FOR_MS,
  meta: { errorTitle: "Couldn’t check your issue trackers" },
})

/** The folders of every project, whose repositories have issues to list. */
export function projectFolders(): string[] {
  const { projects } = useProjectStore.getState()
  return [...new Set(projects.flatMap(({ folders }) => folders))].sort()
}

/**
 * One account's issues. The last list read shows at once, also after a
 * restart, while the tracker is asked again.
 */
export function issueInboxOptions(account: IssueAccount) {
  const { tracker, host } = account
  const key = issueAccountKey(account)
  return queryOptions({
    queryKey: ["issue-inbox", key],
    queryFn: async () => {
      const inbox = await callDesktop(
        "issue_inbox",
        { tracker, host, folders: projectFolders() },
        issueInboxSchema
      )
      keepIssueInbox(key, inbox)
      return inbox
    },
    initialData: () => readKeptIssueInbox(key)?.inbox,
    initialDataUpdatedAt: () => readKeptIssueInbox(key)?.readAt,
    staleTime: FRESH_FOR_MS,
    gcTime: KEEP_MS,
    refetchInterval: REFRESH_MS,
    retry: 1,
  })
}

/** One issue's description, conversation and what can be changed in it. */
export function issueDetailOptions(url: string, account?: string) {
  return queryOptions({
    queryKey: ["issue-detail", url, account],
    queryFn: () => callDesktop("issue_detail", { url }, issueDetailSchema),
    staleTime: FRESH_FOR_MS,
    refetchInterval: REFRESH_MS,
    gcTime: KEEP_MS,
    retry: 1,
  })
}

/** What the last lists read know about an issue, if it's in one. */
export function findListedIssue(
  url: string,
  account: IssueAccount | undefined
): IssueSummary | undefined {
  if (!account) return undefined
  const inbox = queryClient.getQueryData(issueInboxOptions(account).queryKey)
  if (!inbox) return undefined
  const { assigned, created, involved, others, closed } = inbox
  return [...assigned, ...created, ...involved, ...others, ...closed].find(
    (issue) => isSameIssue(issue.url, url)
  )
}

/** What was read of an issue so far, by its page or the lists. */
export function findKnownIssue(
  url: string,
  account: IssueAccount | undefined
): IssueSummary | undefined {
  if (!account) return undefined
  const { queryKey } = issueDetailOptions(url, issueAccountKey(account))
  return queryClient.getQueryData(queryKey) ?? findListedIssue(url, account)
}

/** The people and labels to choose from, read when a picker opens. */
export function issueChoicesOptions(url: string, account?: string) {
  const address = readIssueUrl(url)
  // Issues of a repository share them. Elsewhere a link doesn't say its place.
  const place =
    address?.tracker === "github" || address?.tracker === "gitlab"
      ? address.place.toLowerCase()
      : url
  return queryOptions({
    queryKey: ["issue-choices", place, account],
    queryFn: () => callDesktop("issue_choices", { url }, issueChoicesSchema),
    staleTime: REFRESH_MS,
    retry: 1,
  })
}

/** Where an account can create issues. */
export function issuePlacesOptions(account: IssueAccount) {
  const { tracker, host } = account
  return queryOptions({
    queryKey: ["issue-places", issueAccountKey(account)],
    queryFn: () =>
      callDesktop(
        "issue_places",
        { tracker, host, folders: projectFolders() },
        issuePlacesSchema
      ),
    staleTime: REFRESH_MS,
    retry: 1,
  })
}

/** Reads it again now, with how it stands in the lists. */
export async function refreshIssue(url: string): Promise<void> {
  void queryClient.invalidateQueries({ queryKey: ["issue-inbox"] })
  await queryClient.invalidateQueries({ queryKey: ["issue-detail", url] })
}

/** Changes it on its tracker, then reads it again so the page shows what's there. */
export async function changeIssue(
  url: string,
  change: IssueChange
): Promise<void> {
  await callDesktop("issue_edit", { url, change }, z.null())
  await refreshIssue(url)
}

/** Creates an issue and answers its link. */
export async function createIssue(
  { tracker, host }: IssueAccount,
  issue: NewIssue
): Promise<string> {
  const url = await callDesktop(
    "create_issue",
    { tracker, host, issue },
    z.string()
  )
  void queryClient.invalidateQueries({ queryKey: ["issue-inbox"] })
  return url
}

/** Checks a tracker's key and keeps it on this computer, outside the page. */
export async function connectTracker(
  tracker: TrackerId,
  form: TrackerForm
): Promise<IssueAccount> {
  const account = await callDesktop(
    "connect_issue_tracker",
    { tracker, form },
    issueAccountSchema
  )
  await queryClient.invalidateQueries({
    queryKey: issueAccountsOptions.queryKey,
  })
  return account
}

/** Forgets a tracker's key, and what was read with it. */
export async function disconnectTracker(account: IssueAccount): Promise<void> {
  const { tracker } = account
  await callDesktop("disconnect_issue_tracker", { tracker }, z.null())
  const key = issueAccountKey(account)
  dropKeptIssueInbox(key)
  queryClient.setQueryData(issueAccountsOptions.queryKey, (accounts) =>
    accounts?.filter((other) => issueAccountKey(other) !== key)
  )
  for (const kind of ["issue-inbox", "issue-places"]) {
    queryClient.removeQueries({ queryKey: [kind, key] })
  }
  queryClient.removeQueries({
    predicate: ({ queryKey: [kind, , account] }) =>
      (kind === "issue-detail" || kind === "issue-choices") && account === key,
  })
}

/** Reads an issue for an agent, from the tracker. */
export function fetchIssue(url: string): Promise<IssueDetail> {
  return callDesktop("issue_detail", { url }, issueDetailSchema)
}
