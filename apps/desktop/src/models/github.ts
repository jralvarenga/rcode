import { z } from "zod"

import { mergeableSchema } from "@/models/pull-request"

export const contributionDaySchema = z.object({
  /** `YYYY-MM-DD`, in the account's time zone. */
  date: z.string(),
  count: z.number(),
  /** GitHub's quartile: 0 for none, up to 4. */
  level: z.number().int().min(0).max(4),
})

export const authoredPullRequestSchema = z.object({
  number: z.number(),
  title: z.string(),
  url: z.string(),
  state: z.enum(["open", "draft", "merged", "closed"]),
  repository: z.string(),
  mergeable: mergeableSchema,
  createdAt: z.coerce.date(),
})

export const githubActivitySchema = z.object({
  login: z.string(),
  total: z.number(),
  days: z.array(contributionDaySchema),
  pullRequests: z.array(authoredPullRequestSchema),
})

export type ContributionDay = z.infer<typeof contributionDaySchema>
export type AuthoredPullRequest = z.infer<typeof authoredPullRequestSchema>
export type GithubActivity = z.infer<typeof githubActivitySchema>
