import { z } from "zod"

/** A piece of a text, and whether it's what was searched. */
const segmentSchema = z.object({ text: z.string(), isMatch: z.boolean() })
export type TextSegment = z.infer<typeof segmentSchema>

const messageMatchSchema = z.object({
  chatId: z.string(),
  turnId: z.string(),
  /** Which message of the chat, counted from 0. */
  position: z.number(),
  source: z.enum(["user", "agent"]),
  sentAt: z.coerce.date(),
  snippet: z.array(segmentSchema),
  /** How many messages of the chat match, this one included. */
  hits: z.number(),
})
/** The best message of a chat for what was searched. */
export type MessageMatch = z.infer<typeof messageMatchSchema>

export const messageMatchesSchema = z.array(messageMatchSchema)

export const chatPreviewSchema = z.object({
  prompt: z.string().nullable(),
  reply: z.string().nullable(),
})
export type ChatPreview = z.infer<typeof chatPreviewSchema>
