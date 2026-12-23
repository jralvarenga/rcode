import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"

import { PullRequestsPage } from "@/pages/pull-requests-page"

/** The overview, and the changed files kept apart on their own. */
export const pullRequestTabs = ["overview", "files"] as const
export type PullRequestTab = (typeof pullRequestTabs)[number]

export const Route = createFileRoute("/pull-requests")({
  // The open pull request and tab live in the address, so back and forward
  // move between them.
  validateSearch: z.object({
    pr: z
      .string()
      .regex(/^https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/pull\/\d+$/)
      .optional()
      .catch(undefined),
    tab: z.enum(pullRequestTabs).optional().catch(undefined),
  }),
  component: PullRequestsPage,
})
