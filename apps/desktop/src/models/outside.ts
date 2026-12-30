import { z } from "zod"

/**
 * What an outside app may do (FR-OR-9): only read, or also start, message and
 * stop chats with at most this access.
 */
export const outsideLevelSchema = z.enum(["read", "ask", "edits", "full"])

export type OutsideLevel = z.infer<typeof outsideLevelSchema>

export const outsideStatusSchema = z.object({
  isEnabled: z.boolean(),
  isRunning: z.boolean(),
  port: z.number(),
  /** Where agents on this computer connect. */
  url: z.string(),
  /** Where cloud apps connect, through T3 Connect's tunnel, while it runs. */
  tunnelUrl: z.string().nullable(),
  /** Sign-ins the person hasn't answered. */
  waiting: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      redirectHost: z.string(),
      asks: outsideLevelSchema,
      /** The letters its sign-in page shows. */
      check: z.string(),
      /** It came through T3 Connect's tunnel, not from this computer. */
      isRemote: z.boolean(),
      createdAt: z.number(),
    })
  ),
  agents: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      redirectHost: z.string(),
      level: outsideLevelSchema,
      createdAt: z.number(),
      lastUsedAt: z.number(),
      expiresAt: z.number(),
    })
  ),
})

export type OutsideStatus = z.infer<typeof outsideStatusSchema>
export type OutsideAgent = OutsideStatus["agents"][number]
export type WaitingSignIn = OutsideStatus["waiting"][number]

export const outsideCodeSchema = z.object({
  code: z.string(),
  expiresAt: z.number(),
})

export type OutsideCode = z.infer<typeof outsideCodeSchema>
