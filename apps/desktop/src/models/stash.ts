import { z } from "zod"

import type { ChatAttachment, Mention } from "@/models/chat"
import {
  attachmentSchema,
  lineCommentsSchema,
  mentionsSchema,
} from "@/models/history"
import type { LineComment } from "@/models/line-comment"

/**
 * A prompt put aside from a composer to send later, from any chat (FR-CH-1).
 * Its files are copies of its own, kept as if it were a chat whose id is
 * `stash-<id>`, so they outlive the chat they came from.
 */
export type StashEntry = {
  id: string
  createdAt: number
  text: string
  /** The references and prompt mode written in the text. */
  mentions?: Mention[]
  attachments: ChatAttachment[]
  lineComments?: LineComment[]
}

export const stashEntrySchema = z.object({
  id: z.string(),
  createdAt: z.number(),
  text: z.string(),
  mentions: mentionsSchema,
  attachments: z.array(attachmentSchema),
  lineComments: lineCommentsSchema,
}) satisfies z.ZodType<StashEntry>
