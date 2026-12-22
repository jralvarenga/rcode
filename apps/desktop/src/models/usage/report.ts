import { z } from "zod"

export const transcriptProviders = ["openai", "claude", "grok"] as const
export type TranscriptProvider = (typeof transcriptProviders)[number]

const tokenCount = z.number().int().nonnegative()
const costAmount = z.number().nonnegative()

const usageRowSchema = z.object({
  bucket: z.string(),
  provider: z.enum(transcriptProviders),
  model: z.string(),
  tokens: z.object({
    input: tokenCount,
    cached: tokenCount,
    created: tokenCount,
    output: tokenCount,
    reasoning: tokenCount,
  }),
  cost: z.object({
    input: costAmount,
    cached: costAmount,
    created: costAmount,
    output: costAmount,
    unsplit: costAmount,
  }),
  costUsd: costAmount.nullable(),
  cacheSavingsUsd: z.number().nullable(),
  unpriced: z.boolean(),
  sessions: z.array(tokenCount),
})

export const usageReportSchema = z.object({
  buckets: z.array(z.string()),
  rows: z.array(usageRowSchema),
})

export type UsageRow = z.infer<typeof usageRowSchema>
export type UsageReport = z.infer<typeof usageReportSchema>
