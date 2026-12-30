import { createFileRoute, notFound } from "@tanstack/react-router"

import { issueUrlOf } from "@/lib/issues/links"
import { IssuePage } from "@/pages/issue-page"

/** One issue, in a tab of its own. Its address is its link without `https://`. */
export const Route = createFileRoute("/issues/$")({
  beforeLoad: ({ params }) => {
    if (!issueUrlOf(params._splat)) throw notFound()
  },
  component: IssueRoute,
})

function IssueRoute() {
  const url = issueUrlOf(Route.useParams()._splat)
  return url ? <IssuePage key={url} url={url} /> : null
}
