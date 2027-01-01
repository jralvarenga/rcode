import type { CommentTarget } from "@/lib/comments/drafts"
import { trackerWords } from "@/lib/issues/trackers"
import type { IssueDetail } from "@/models/issue"

/** An issue, as its comment composer needs it. */
export function issueComment({
  url,
  tracker,
  attaches,
}: Pick<IssueDetail, "url" | "tracker" | "attaches">): CommentTarget {
  const { term, name } = trackerWords(tracker)
  return { url, term, site: name, attaches, needsWrite: tracker === "github" }
}
