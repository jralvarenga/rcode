import { z } from "zod"

/** One limit of a provider's plan, such as five hours or a week. */
export const usageLimitSchema = z.object({
  /** What it covers when it isn't the whole plan, such as one model. */
  scope: z.string().nullable(),
  windowMinutes: z.number().nullable(),
  usedPercent: z.number(),
  /** Arrives as an ISO date or as milliseconds, depending on the CLI. */
  resetsAt: z.coerce.date().nullable(),
})

export type UsageLimit = z.infer<typeof usageLimitSchema>

/** How much of the model's context window a conversation takes. */
export type ContextUsage = {
  usedTokens: number
  maxTokens: number
  /** What fills it, such as messages, tools or skills, largest first. */
  segments: { label: string; tokens: number }[]
}
