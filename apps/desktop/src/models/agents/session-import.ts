import { z } from "zod"

import type { AgentId } from "@/models/chat"

/** A conversation an agent's CLI had outside of rcode (FR-AG-8). */
const importableSessionSchema = z.object({
  id: z.string(),
  title: z.string().nullable(),
  folder: z.string(),
  /** The checkout it worked in, when that isn't the project's own. */
  worktree: z.string().nullable(),
  branch: z.string().nullable(),
  /** 0 when its CLI doesn't say. */
  updatedAt: z.number(),
  /** The chat that already goes on with it. */
  chatId: z.string().nullable(),
})

export const importableSessionsSchema = z.object({
  state: z.enum(["ready", "notInstalled", "signedOut", "unsupported"]),
  sessions: z.array(importableSessionSchema),
  /** How many were left out because their folder is gone. */
  missing: z.number(),
})

/** What was said in one. Each step is checked on its own. */
export const transcriptSchema = z.object({
  steps: z.array(
    z.discriminatedUnion("type", [
      z.object({
        type: z.literal("prompt"),
        at: z.number().nullable(),
        text: z.string(),
      }),
      z.object({
        type: z.literal("event"),
        at: z.number().nullable(),
        event: z.unknown(),
      }),
    ])
  ),
  /** How many earlier messages of the person were left out. */
  omitted: z.number(),
  model: z.string().nullable(),
})

export type ImportableSessions = z.infer<typeof importableSessionsSchema>
export type ImportableSession = z.infer<typeof importableSessionSchema> & {
  agent: AgentId
}
export type Transcript = z.infer<typeof transcriptSchema>
