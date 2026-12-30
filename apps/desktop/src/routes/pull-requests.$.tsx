import { createFileRoute, notFound } from "@tanstack/react-router"
import { z } from "zod"

import { pullRequestTabs, pullRequestUrlOf } from "@/lib/pull-requests/links"
import { PullRequestPage } from "@/pages/pull-request-page"

/**
 * A pull request of GitLab, Bitbucket, Origin or Azure DevOps, in a tab of
 * its own. Its
 * address is its link without `https://`.
 */
export const Route = createFileRoute("/pull-requests/$")({
  validateSearch: z.object({
    tab: z.enum(pullRequestTabs).optional().catch(undefined),
  }),
  beforeLoad: ({ params }) => {
    if (!pullRequestUrlOf(params._splat)) throw notFound()
  },
  component: PullRequestRoute,
})

function PullRequestRoute() {
  const url = pullRequestUrlOf(Route.useParams()._splat)
  const { tab } = Route.useSearch()
  if (!url) return null
  return <PullRequestPage key={url} tab={tab ?? "overview"} url={url} />
}
