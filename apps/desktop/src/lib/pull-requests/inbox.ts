import type {
  PullRequestInbox,
  PullRequestSummary,
} from "@/models/pull-request"

/** How many closed ones rcode reads, the same as `LISTED_CLOSED` in Rust. */
const CLOSED_READ = 50

export type InboxSectionId =
  | "review"
  | "returned"
  | "approved"
  | "waiting"
  | "drafts"
  | "assigned"
  | "watching"
  | "closed"

export interface InboxSection {
  id: InboxSectionId
  title: string
  rows: PullRequestSummary[]
  isFoldedAtFirst?: boolean
  /** Whether GitHub has more than the ones read. */
  isPartial?: boolean
}

/**
 * The sections of the list, by what each pull request waits for: the person's
 * own are split by how their review is going. Empty ones are there too.
 */
export function inboxSections(inbox: PullRequestInbox): InboxSection[] {
  const drafts = inbox.mine.filter(({ state }) => state === "draft")
  const ready = inbox.mine.filter(({ state }) => state !== "draft")
  const isReturned = (pr: PullRequestSummary) =>
    pr.reviewDecision === "changes_requested"
  const isApproved = (pr: PullRequestSummary) =>
    pr.reviewDecision === "approved"
  return [
    { id: "review", title: "Needs your review", rows: inbox.review },
    {
      id: "returned",
      title: "Returned to you",
      rows: ready.filter(isReturned),
    },
    { id: "approved", title: "Approved", rows: ready.filter(isApproved) },
    {
      id: "waiting",
      title: "Waiting for reviewers",
      rows: ready.filter((pr) => !isReturned(pr) && !isApproved(pr)),
    },
    { id: "drafts", title: "Drafts", rows: drafts },
    { id: "assigned", title: "Assigned to you", rows: inbox.assigned },
    { id: "watching", title: "Watching", rows: inbox.watching },
    {
      id: "closed",
      title: "Merged and closed",
      rows: inbox.closed,
      isFoldedAtFirst: true,
      isPartial: inbox.closed.length >= CLOSED_READ,
    },
  ]
}

/** The repositories of the pull requests read, in order. */
export function inboxRepositories(sections: InboxSection[]): string[] {
  const names = sections.flatMap(({ rows }) => rows.map((pr) => pr.repository))
  return [...new Set(names)].sort((a, b) => a.localeCompare(b))
}

/** Who has those repositories: organizations and people, in order. */
export function repositoryOwners(repositories: string[]): string[] {
  const owners = repositories.map((name) => name.split("/")[0] ?? name)
  return [...new Set(owners)].sort((a, b) => a.localeCompare(b))
}

/** Whether a repository is in a scope: an owner's name, or `owner/name`. */
export function isInScope(repository: string, scope: string): boolean {
  return repository === scope || repository.startsWith(`${scope}/`)
}

/** Keeps the rows of a repository or an owner that have every word. */
export function filterSections(
  sections: InboxSection[],
  { scope, text }: { scope?: string; text: string }
): InboxSection[] {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const matches = (pr: PullRequestSummary) => {
    if (scope && !isInScope(pr.repository, scope)) return false
    const about =
      `${pr.title} ${pr.repository} ${pr.headRef} ${pr.author?.login ?? ""} #${pr.number}`.toLowerCase()
    return words.every((word) => about.includes(word))
  }
  return sections.map((section) => ({
    ...section,
    rows: section.rows.filter(matches),
  }))
}

export type InboxSortKey = "updated" | "title" | "changes"

export interface InboxSort {
  key: InboxSortKey
  isDescending: boolean
}

export const defaultSort: InboxSort = { key: "updated", isDescending: true }

/** What a click on a column's head sorts by: it, then it the other way. */
export function nextSort(current: InboxSort, key: InboxSortKey): InboxSort {
  if (current.key === key) return { key, isDescending: !current.isDescending }
  return { key, isDescending: key !== "title" }
}

export function sortRows(
  rows: readonly PullRequestSummary[],
  { key, isDescending }: InboxSort
): PullRequestSummary[] {
  const compare = {
    updated: (a, b) => a.updatedAt.getTime() - b.updatedAt.getTime(),
    title: (a, b) => a.title.localeCompare(b.title),
    changes: (a, b) => a.additions + a.deletions - (b.additions + b.deletions),
  } satisfies Record<
    InboxSortKey,
    (a: PullRequestSummary, b: PullRequestSummary) => number
  >
  const sign = isDescending ? -1 : 1
  return [...rows].sort((a, b) => sign * compare[key](a, b))
}

export interface StackPlace {
  /** 1 is the one based on a branch without a pull request. */
  position: number
  total: number
}

/**
 * Where each open pull request is in its stack, by link: one is on top of the
 * one whose branch is its base. Those that stand alone aren't in it. Only
 * what was read counts, so someone else's part of a stack can be missing.
 */
export function stackPlaces(sections: InboxSection[]): Map<string, StackPlace> {
  const open = sections
    .flatMap(({ rows }) => rows)
    .filter(({ state }) => state === "open" || state === "draft")
  const branch = (repository: string, name: string) => `${repository}\n${name}`
  const byHead = new Map(
    open
      .filter(({ isFork }) => !isFork)
      .map((pr) => [branch(pr.repository, pr.headRef), pr])
  )
  const parentOf = (pr: PullRequestSummary) =>
    byHead.get(branch(pr.repository, pr.baseRef))

  /** From one down to the first of its stack. Two can't be on each other. */
  const chainOf = (pr: PullRequestSummary) => {
    const chain = [pr]
    let parent = parentOf(pr)
    while (parent && !chain.includes(parent)) {
      chain.push(parent)
      parent = parentOf(parent)
    }
    return chain
  }

  const totals = new Map<string, number>()
  const chains = open.map(chainOf)
  for (const chain of chains) {
    for (const { url } of chain) {
      totals.set(url, Math.max(totals.get(url) ?? 0, chain.length))
    }
  }
  return new Map(
    chains.flatMap((chain) => {
      const url = chain[0]?.url
      const total = url ? totals.get(url) : undefined
      return url && total && total > 1
        ? [[url, { position: chain.length, total }] as const]
        : []
    })
  )
}
