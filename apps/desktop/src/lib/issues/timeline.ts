import type { IssueComment, IssueDetail, IssueEvent } from "@/models/issue"

export type TimelineItem =
  | { type: "comment"; entry: IssueComment }
  | { type: "event"; entry: IssueEvent }

/**
 * The comments read last, after the older ones the person asked for. The
 * latest read wins, so one that was deleted since doesn't stay.
 */
export function mergeComments(
  latest: IssueComment[],
  older: IssueComment[]
): IssueComment[] {
  const since = latest[0]?.at.getTime() ?? Number.POSITIVE_INFINITY
  const seen = new Set(latest.map(({ id }) => id))
  const before = older.filter((comment) => {
    if (seen.has(comment.id) || comment.at.getTime() > since) return false
    seen.add(comment.id)
    return true
  })
  return [...before, ...latest].sort((a, b) => a.at.getTime() - b.at.getTime())
}

/**
 * The comments and what happened, oldest first. When older comments weren't
 * read, what happened before the first one here is left out too, or it would
 * look like nobody said anything about it.
 */
export function issueTimeline({
  comments,
  events,
  hasOlderComments,
}: Pick<IssueDetail, "comments" | "events"> & {
  hasOlderComments: boolean
}): TimelineItem[] {
  const since = hasOlderComments ? (comments[0]?.at.getTime() ?? 0) : 0
  const items: TimelineItem[] = [
    ...comments.map((entry) => ({ type: "comment" as const, entry })),
    ...events
      .filter(({ at }) => at.getTime() >= since)
      .map((entry) => ({ type: "event" as const, entry })),
  ]
  return items.sort((a, b) => a.entry.at.getTime() - b.entry.at.getTime())
}
