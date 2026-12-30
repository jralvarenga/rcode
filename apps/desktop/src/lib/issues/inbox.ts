import { formatKey } from "@/lib/issues/trackers"
import type { IssueInbox, IssueSummary, TrackerId } from "@/models/issue"

/** How many closed ones rcode reads, the same as `LISTED` in Rust. */
const CLOSED_READ = 50

const issueLists = [
  "assigned",
  "created",
  "involved",
  "others",
  "closed",
] as const
export type IssueSectionId = (typeof issueLists)[number]

/** The lists of every account together. */
export type IssueLists = Pick<IssueInbox, IssueSectionId> & {
  /** Whether a tracker has more closed ones than the ones read. */
  isClosedPartial: boolean
}

/**
 * Puts the lists of several accounts together, the latest first. A tracker
 * that couldn't be read has nothing to add, and holds back none of the others.
 */
export function mergeIssueInboxes(
  inboxes: readonly (IssueInbox | undefined)[]
): IssueLists {
  const read = inboxes.filter((inbox) => inbox !== undefined)
  const merged = Object.fromEntries(
    issueLists.map((list) => [
      list,
      read
        .flatMap((inbox) => inbox[list])
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()),
    ])
  ) as Pick<IssueInbox, IssueSectionId>
  return {
    ...merged,
    isClosedPartial: read.some(({ closed }) => closed.length >= CLOSED_READ),
  }
}

export interface IssueSection {
  id: IssueSectionId
  title: string
  rows: IssueSummary[]
  isFoldedAtFirst?: boolean
  isPartial?: boolean
}

/** The sections of the list, by what each issue is to the person. */
export function issueSections(inbox: IssueLists): IssueSection[] {
  return [
    { id: "assigned", title: "Assigned to you", rows: inbox.assigned },
    { id: "created", title: "Created by you", rows: inbox.created },
    { id: "involved", title: "Following", rows: inbox.involved },
    { id: "others", title: "In your projects", rows: inbox.others },
    {
      id: "closed",
      title: "Closed",
      rows: inbox.closed,
      isFoldedAtFirst: true,
      isPartial: inbox.isClosedPartial,
    },
  ]
}

/** What the list can be narrowed to: a whole tracker, or one place in it. */
export interface IssueScope {
  tracker: TrackerId
  place?: string
}

/** `jira`, or `jira:Payments`, which is how a menu keeps it. */
export function issueScopeId({ tracker, place }: IssueScope): string {
  return place === undefined ? tracker : `${tracker}:${place}`
}

/** The trackers and places of the issues read, in the order of the menu. */
export function listScopes(sections: readonly IssueSection[]): IssueScope[] {
  const found = new Map<string, IssueScope>()
  for (const { rows } of sections) {
    for (const { tracker, place } of rows) {
      found.set(tracker, { tracker })
      if (place) found.set(issueScopeId({ tracker, place }), { tracker, place })
    }
  }
  return [...found.values()].sort(
    (a, b) =>
      a.tracker.localeCompare(b.tracker) ||
      (a.place ?? "").localeCompare(b.place ?? "")
  )
}

function isInScope(issue: IssueSummary, scope: string): boolean {
  const { tracker, place } = issue
  return scope === tracker || scope === issueScopeId({ tracker, place })
}

/** Every issue read, each once. */
export function eachIssue(lists: IssueLists): IssueSummary[] {
  const found = new Map<string, IssueSummary>()
  for (const name of issueLists) {
    for (const issue of lists[name]) {
      if (!found.has(issue.url)) found.set(issue.url, issue)
    }
  }
  return [...found.values()]
}

/** Whether an issue has every word of a search. */
export function issueMatches(issue: IssueSummary, text: string): boolean {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const about = [
    issue.title,
    issue.place,
    formatKey(issue),
    issue.state.name,
    issue.author?.login,
    ...issue.assignees.map(({ login }) => login),
    ...issue.labels.map(({ name }) => name),
  ]
    .join(" ")
    .toLowerCase()
  return words.every((word) => about.includes(word))
}

/** Keeps the rows of a scope that have every word. */
export function filterIssues(
  sections: readonly IssueSection[],
  { scope, text }: { scope?: string; text: string }
): IssueSection[] {
  const matches = (issue: IssueSummary) =>
    (!scope || isInScope(issue, scope)) && issueMatches(issue, text)
  return sections.map((section) => ({
    ...section,
    rows: section.rows.filter(matches),
  }))
}

export type IssueSortKey = "updated" | "title" | "priority"

export interface IssueSort {
  key: IssueSortKey
  isDescending: boolean
}

export const defaultIssueSort: IssueSort = {
  key: "updated",
  isDescending: true,
}

/** What a click on a column's head sorts by: it, then it the other way. */
export function nextIssueSort(
  current: IssueSort,
  key: IssueSortKey
): IssueSort {
  if (current.key === key) return { key, isDescending: !current.isDescending }
  return { key, isDescending: key !== "title" }
}

/** Those without a priority go after the low ones. */
const rank = ({ priority }: IssueSummary) => 5 - (priority ?? 5)

export function sortIssues(
  rows: readonly IssueSummary[],
  { key, isDescending }: IssueSort
): IssueSummary[] {
  const compare: Record<
    IssueSortKey,
    (a: IssueSummary, b: IssueSummary) => number
  > = {
    updated: (a, b) => a.updatedAt.getTime() - b.updatedAt.getTime(),
    title: (a, b) => a.title.localeCompare(b.title),
    priority: (a, b) => rank(a) - rank(b),
  }
  const sign = isDescending ? -1 : 1
  return [...rows].sort((a, b) => sign * compare[key](a, b))
}
