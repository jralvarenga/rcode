import { formatNumber } from "@/lib/pull-requests/hosts"
import type { HostId } from "@/models/accounts/connection"
import type {
  PullRequestInbox,
  PullRequestSummary,
} from "@/models/pull-request"

/** How many closed ones rcode reads, the same as `LISTED_CLOSED` in Rust. */
const CLOSED_READ = 50

type Lists = "review" | "mine" | "assigned" | "watching" | "closed"

/** The lists of one account, or of every account together. */
export type InboxLists = Pick<PullRequestInbox, Lists> & {
  /** Whether a host has more closed ones than the ones read. */
  isClosedPartial?: boolean
}

const lists: readonly Lists[] = [
  "review",
  "mine",
  "assigned",
  "watching",
  "closed",
]

/**
 * Puts the lists of several accounts together, the latest first. A host that
 * couldn't be read has nothing to add, and holds back none of the others.
 */
export function mergeInboxes(
  inboxes: readonly (PullRequestInbox | undefined)[]
): InboxLists {
  const read = inboxes.filter((inbox) => inbox !== undefined)
  const merged = Object.fromEntries(
    lists.map((list) => {
      const seen = new Set<string>()
      const rows = read
        .flatMap((inbox) => inbox[list])
        .filter((pr) => {
          const key = pr.url.toLowerCase()
          if (seen.has(key)) return false
          seen.add(key)
          return true
        })
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
      return [list, rows]
    })
  ) as Pick<PullRequestInbox, Lists>
  return {
    ...merged,
    isClosedPartial: read.some(({ closed }) => closed.length >= CLOSED_READ),
  }
}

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
  /** Whether a host has more than the ones read. */
  isPartial?: boolean
}

/**
 * The sections of the list, by what each pull request waits for: the person's
 * own are split by how their review is going. Empty ones are there too.
 */
export function inboxSections(inbox: InboxLists): InboxSection[] {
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
      isPartial: inbox.isClosedPartial ?? inbox.closed.length >= CLOSED_READ,
    },
  ]
}

/**
 * What a repository or an owner is chosen by: its name on GitHub, as before
 * other hosts, and `host:name` on the others, since names repeat across hosts.
 */
export function scopeId(host: HostId, name: string): string {
  return host === "github" ? name : `${host}:${name}`
}

/** The host and name a scope stands for. */
export function readScope(scope: string): { host: HostId; name: string } {
  const [, host, name] =
    scope.match(
      /^(gitlab|bitbucket|origin|azure|forgejo|bitbucketDataCenter):(.+)$/
    ) ?? []
  return host && name
    ? { host: host as HostId, name }
    : { host: "github", name: scope }
}

/** The repositories of the pull requests read, in order. */
export function inboxRepositories(sections: InboxSection[]): string[] {
  const names = sections.flatMap(({ rows }) =>
    rows.map((pr) => scopeId(pr.host, pr.repository))
  )
  return [...new Set(names)].sort((a, b) => a.localeCompare(b))
}

/** Who has those repositories: organizations, groups and people, in order. */
export function repositoryOwners(repositories: string[]): string[] {
  const owners = repositories.map((scope) => {
    const { host, name } = readScope(scope)
    return scopeId(host, name.split("/")[0] ?? name)
  })
  return [...new Set(owners)].sort((a, b) => a.localeCompare(b))
}

/** Whether a pull request is in a scope: an owner, or `owner/name`. */
export function isInScope(
  pr: Pick<PullRequestSummary, "host" | "repository">,
  scope: string
): boolean {
  const { host, name } = readScope(scope)
  return (
    pr.host === host &&
    (pr.repository === name || pr.repository.startsWith(`${name}/`))
  )
}

/** Keeps the rows of a repository or an owner that have every word. */
export function filterSections(
  sections: InboxSection[],
  { scope, text }: { scope?: string; text: string }
): InboxSection[] {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const matches = (pr: PullRequestSummary) => {
    if (scope && !isInScope(pr, scope)) return false
    const about =
      `${pr.title} ${pr.repository} ${pr.headRef} ${pr.author?.login ?? ""} ${formatNumber(pr.host, pr.number)} #${pr.number}`.toLowerCase()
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
    changes: (a, b) => changes(a) - changes(b),
  } satisfies Record<
    InboxSortKey,
    (a: PullRequestSummary, b: PullRequestSummary) => number
  >
  const sign = isDescending ? -1 : 1
  return [...rows].sort((a, b) => sign * compare[key](a, b))
}

/** How many lines changed, or none when the host's list doesn't say. */
function changes({ additions, deletions }: PullRequestSummary): number {
  return (additions ?? 0) + (deletions ?? 0)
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

  const branch = (
    { host, repository }: Pick<PullRequestSummary, "host" | "repository">,
    name: string
  ) => `${host}\n${repository.toLowerCase()}\n${name}`
  const byHead = new Map<string, PullRequestSummary | null>()
  for (const pr of open.values()) {
    if (pr.isFork) continue
    const head = branch(pr, pr.headRef)
    // Two PRs can use the same head with different bases.
    byHead.set(head, byHead.has(head) ? null : pr)
  }

  const roots: PullRequestSummary[] = []
  const children = new Map<PullRequestSummary, PullRequestSummary[]>()
  for (const pr of open.values()) {
    const parent = byHead.get(branch(pr, pr.baseRef))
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

const stackIndexes = new WeakMap<InboxLists, Map<string, StackPlace>>()

/** Shares one stack index per inbox response across the inbox and chat rows. */
export function inboxStackPlaces(inbox: InboxLists): Map<string, StackPlace> {
  const cached = stackIndexes.get(inbox)
  if (cached) return cached
  const places = stackPlaces(inboxSections(inbox))
  stackIndexes.set(inbox, places)
  return places
}
