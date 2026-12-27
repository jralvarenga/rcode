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
  /** The numbered place in the list, with parents before their dependents. */
  position: number
  total: number
  members: readonly PullRequestSummary[]
}

/** Groups open and draft PRs that target one another in the same repository. */
export function stackPlaces(sections: InboxSection[]): Map<string, StackPlace> {
  const open = new Map<string, PullRequestSummary>()
  for (const { rows } of sections) {
    for (const pr of rows) {
      if (pr.state === "open" || pr.state === "draft") {
        open.set(pr.url.toLowerCase(), pr)
      }
    }
  }

  const branch = (repository: string, name: string) =>
    `${repository.toLowerCase()}\n${name}`
  const byHead = new Map<string, PullRequestSummary | null>()
  for (const pr of open.values()) {
    if (pr.isFork) continue
    const head = branch(pr.repository, pr.headRef)
    // Two PRs can use the same head with different bases.
    byHead.set(head, byHead.has(head) ? null : pr)
  }

  const roots: PullRequestSummary[] = []
  const children = new Map<PullRequestSummary, PullRequestSummary[]>()
  for (const pr of open.values()) {
    const parent = byHead.get(branch(pr.repository, pr.baseRef))
    if (!parent || parent === pr) {
      roots.push(pr)
      continue
    }
    const siblings = children.get(parent) ?? []
    siblings.push(pr)
    children.set(parent, siblings)
  }

  const places = new Map<string, StackPlace>()
  for (const root of roots) {
    if (!children.has(root)) continue
    // Walking from the root also leaves out cycles, which have no base.
    const members = [root]
    for (const parent of members) {
      const dependents = children.get(parent) ?? []
      members.push(...dependents.sort((a, b) => a.number - b.number))
    }
    members.forEach((pr, index) => {
      places.set(pr.url.toLowerCase(), {
        position: index + 1,
        total: members.length,
        members,
      })
    })
  }
  return places
}

const stackIndexes = new WeakMap<PullRequestInbox, Map<string, StackPlace>>()

/** Shares one stack index per inbox response across the inbox and chat rows. */
export function inboxStackPlaces(
  inbox: PullRequestInbox
): Map<string, StackPlace> {
  const cached = stackIndexes.get(inbox)
  if (cached) return cached
  const places = stackPlaces(inboxSections(inbox))
  stackIndexes.set(inbox, places)
  return places
}
