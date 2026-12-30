import { z } from "zod"

/** Whether this computer's chats run in a server of their own (FR-RM-2). */
export const serverStatusSchema = z.object({
  isEnabled: z.boolean(),
  isRunning: z.boolean(),
  startsAtLogin: z.boolean(),
  canStartAtLogin: z.boolean(),
})

export type ServerStatus = z.infer<typeof serverStatusSchema>
