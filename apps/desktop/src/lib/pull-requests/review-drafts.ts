import type { FileDiffMetadata } from "@pierre/diffs"
import { z } from "zod"
import { create } from "zustand"
import { persist } from "zustand/middleware"

import {
  diffLines,
  findQuoted,
  labelLines,
  type Picked,
  quoteLines,
  type ShownLine,
} from "@/lib/line-comments/lines"
import { dropPictures } from "@/lib/pictures/pending"
import type { LinePosition } from "@/models/pull-request"

const positionSchema = z.object({
  kind: z.enum(["context", "added", "removed"]),
  old: z.number(),
  new: z.number(),
}) satisfies z.ZodType<LinePosition>

const pendingCommentSchema = z.object({
  id: z.string(),
  path: z.string(),
  /** What the file was called before, when it was renamed. */
  oldPath: z.string().optional(),
  label: z.string(),
  quote: z.string(),
  index: z.number(),
  /** The first line, when there are several. */
  start: positionSchema.optional(),
  end: positionSchema,
  body: z.string(),
  /** The head commit its lines were read at. */
  commit: z.string(),
})

const reviewDraftSchema = z.object({
  body: z.string(),
  verdict: z.enum(["approve", "comment", "requestChanges"]),
  comments: z.array(pendingCommentSchema),
})

/** A comment on lines that nobody else sees until the review is sent. */
export type PendingComment = z.infer<typeof pendingCommentSchema>
/** A review being written. */
export type ReviewDraft = z.infer<typeof reviewDraftSchema>

const EMPTY: ReviewDraft = { body: "", verdict: "comment", comments: [] }

/** Reviews not sent yet, by pull request. A restart keeps them. */
const useReviewDrafts = create<{ drafts: Record<string, ReviewDraft> }>()(
  persist(() => ({ drafts: {} }), {
    name: "rcode.pullRequests.reviews",
    merge: (saved, current) => {
      const read = z
        .object({ drafts: z.record(z.string(), z.unknown()) })
        .safeParse(saved)
      if (!read.success) return current
      const drafts = Object.entries(read.data.drafts).flatMap(
        ([url, draft]) => {
          const { success, data } = reviewDraftSchema.safeParse(draft)
          return success ? [[url, data] as const] : []
        }
      )
      return { drafts: Object.fromEntries(drafts) }
    },
  })
)

export function useReviewDraft(url: string): ReviewDraft {
  return useReviewDrafts(({ drafts }) => drafts[url] ?? EMPTY)
}

export function readReview(url: string): ReviewDraft {
  return useReviewDrafts.getState().drafts[url] ?? EMPTY
}

/** Changes a review, and forgets it once nothing is left in it. */
export function changeReview(url: string, change: Partial<ReviewDraft>): void {
  const { [url]: draft = EMPTY, ...others } = useReviewDrafts.getState().drafts
  const next = { ...draft, ...change }
  const isEmpty =
    !next.body && !next.comments.length && next.verdict === EMPTY.verdict
  useReviewDrafts.setState({
    drafts: isEmpty ? others : { ...others, [url]: next },
  })
}

export function addPending(url: string, comment: PendingComment): void {
  changeReview(url, { comments: [...readReview(url).comments, comment] })
}

export function removePending(url: string, ids: readonly string[]): void {
  const { comments } = readReview(url)
  for (const { id, body } of comments) if (ids.includes(id)) dropPictures(body)
  changeReview(url, {
    comments: comments.filter(({ id }) => !ids.includes(id)),
  })
}

/** Where a comment goes, with what finds its lines again after a push. */
export function anchorComment(
  file: FileDiffMetadata,
  picked: Picked,
  /** Whether the host takes a comment on several lines. */
  isRanged: boolean
):
  | Pick<
      PendingComment,
      "path" | "oldPath" | "label" | "quote" | "index" | "start" | "end"
    >
  | undefined {
  const lines = diffLines(file)
  const end = lines[picked.end]
  const start = lines[picked.start]
  if (!start || !end) return undefined
  // Hosts refuse lines of two parts of the diff, so it goes on the last one.
  const isWhole = isRanged && start.part === end.part
  const kept = isWhole ? picked : { start: picked.end, end: picked.end }
  return {
    path: file.name,
    oldPath:
      file.prevName && file.prevName !== file.name ? file.prevName : undefined,
    label: labelLines(lines, kept),
    quote: quoteLines(lines, kept),
    index: kept.start,
    start: kept.start < kept.end ? positionOf(start) : undefined,
    end: positionOf(end),
  }
}

function positionOf(line: ShownLine): LinePosition {
  const kind =
    line.mark === "+" ? "added" : line.mark === "-" ? "removed" : "context"
  return { kind, old: line.old ?? 0, new: line.new ?? 0 }
}

/**
 * Moves comments to where a push left their lines. One whose lines changed
 * keeps its commit, so it's known to be about code that is gone.
 */
export function followPush(
  comments: readonly PendingComment[],
  files: ReadonlyMap<string, FileDiffMetadata>,
  commit: string
): PendingComment[] {
  return comments.map((comment) => {
    const file = files.get(comment.path)
    if (comment.commit === commit || !file) return comment
    const picked = findQuoted(diffLines(file), { ...comment, language: "diff" })
    const anchor = picked && anchorComment(file, picked, true)
    return anchor ? { ...comment, ...anchor, commit } : comment
  })
}
