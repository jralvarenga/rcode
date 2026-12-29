import { createFileRoute } from "@tanstack/react-router"

import { BrowserPage } from "@/pages/browser-page"

/** One page of the built-in browser, in a tab of its own. */
export const Route = createFileRoute("/browser/$tabId")({
  component: BrowserRoute,
})

function BrowserRoute() {
  const { tabId } = Route.useParams()
  return <BrowserPage key={tabId} tabId={tabId} />
}
