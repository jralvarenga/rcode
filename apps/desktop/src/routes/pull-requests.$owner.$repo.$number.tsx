import { createFileRoute, notFound } from "@tanstack/react-router"
import { z } from "zod"

import { pullRequestTabs, pullRequestUrl } from "@/lib/pull-requests/links"
import { PullRequestPage } from "@/pages/pull-request-page"

/** One pull request, in a tab of its own. */
export const Route = createFileRoute("/pull-requests/$owner/$repo/$number")({
  validateSearch: z.object({
    tab: z.enum(pullRequestTabs).optional().catch(undefined),
  }),
  beforeLoad: ({ params }) => {
    if (!pullRequestUrl(params)) throw notFound()
  },
  component: PullRequestRoute,
})

function PullRequestRoute() {
  const url = pullRequestUrl(Route.useParams())
  const { tab } = Route.useSearch()
  if (!url) return null
  return <PullRequestPage key={url} tab={tab ?? "overview"} url={url} />
}
