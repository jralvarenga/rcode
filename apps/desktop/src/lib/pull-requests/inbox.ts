import type {
  PullRequestInbox,
  PullRequestSummary,
} from "@/models/pull-request"

/** How many closed ones rcode reads, the same as `LISTED_CLOSED` in Rust. */
const CLOSED_READ = 50

export interface InboxSection {
  title: string
  rows: PullRequestSummary[]
  /** How many show before anyone asks for more. */
  limit: number
  isClosedAtFirst?: boolean
  /** Whether GitHub has more than the ones read. */
  isPartial?: boolean
}

/** The lists of the page, in the order they show and `j`/`k` follow. */
export function inboxSections(inbox: PullRequestInbox): InboxSection[] {
  return [
    { title: "To review", rows: inbox.review, limit: 10 },
    { title: "Yours", rows: inbox.mine, limit: 10 },
    { title: "Assigned", rows: inbox.assigned, limit: 10 },
    { title: "Watching", rows: inbox.watching, limit: 10 },
    {
      title: "Done",
      rows: inbox.closed,
      limit: 10,
      isClosedAtFirst: true,
      isPartial: inbox.closed.length >= CLOSED_READ,
    },
  ]
}
