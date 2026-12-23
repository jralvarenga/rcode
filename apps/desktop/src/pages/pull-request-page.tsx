import { useNavigate } from "@tanstack/react-router"
import { useEffect } from "react"

import { PullRequestView } from "@/components/pull-requests/pull-request-view"
import {
  keepInnerTab,
  type PullRequestTab,
  pullRequestLink,
} from "@/lib/pull-requests/links"

interface Props {
  url: string
  tab: PullRequestTab
}

/** One pull request, over the whole page. The list opens each in its own tab. */
export function PullRequestPage({ url, tab }: Props) {
  const navigate = useNavigate()
  useEffect(() => keepInnerTab(url, tab), [url, tab])

  return (
    <div className="@container flex min-h-0 flex-1 flex-col">
      <PullRequestView
        onOpen={(other) => void navigate(pullRequestLink(other))}
        onTab={(next) =>
          void navigate({
            to: ".",
            search: (search) => ({
              ...search,
              tab: next === "overview" ? undefined : next,
            }),
            replace: true,
          })
        }
        tab={tab}
        url={url}
      />
    </div>
  )
}
