import type { CommentTarget } from "@/lib/comments/drafts"
import { hostWords } from "@/lib/pull-requests/hosts"
import type { PullRequestDetail } from "@/models/pull-request"

/** The hosts that take files, but not from everyone who can comment. */
const needWrite: readonly PullRequestDetail["host"][] = [
  "github",
  "bitbucket",
  "forgejo",
]

/** A pull request, as its comment composer needs it. */
export function pullRequestComment({
  url,
  host,
  attaches,
}: Pick<PullRequestDetail, "url" | "host" | "attaches">): CommentTarget {
  const { term, name } = hostWords(host)
  const needsWrite = needWrite.includes(host)
  return { url, term, site: name, attaches, needsWrite }
}
