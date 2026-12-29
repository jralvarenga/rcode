import { useQuery } from "@tanstack/react-query"
import { useMemo } from "react"

import { LoadFailed } from "@/components/load-failed"
import { GuideSkeleton } from "@/components/pull-requests/guide/guide-skeleton"
import { GuideStart } from "@/components/pull-requests/guide/guide-start"
import { GuideTour } from "@/components/pull-requests/guide/guide-tour"
import { useAskAgent } from "@/hooks/pull-requests/use-ask-agent"
import { useAccountOf } from "@/hooks/pull-requests/use-pull-request-inbox"
import { pullRequestTerm } from "@/lib/pull-requests/hosts"
import { pullRequestDiffOptions } from "@/lib/pull-requests/queries"
import { readChange } from "@/lib/review-guides/normalize"
import { guideOptions, useGuideRun } from "@/lib/review-guides/store"
import { stopGuide, writeGuide } from "@/lib/review-guides/writer"
import type {
  PullRequestDetail,
  PullRequestPreview,
} from "@/models/pull-request"

interface Props {
  pr: PullRequestPreview
  /** What the host says now, which decides whether lines go to the review. */
  detail: PullRequestDetail | undefined
}

/**
 * The Guide tab (FR-PR-5): an agent's ordered tour of the change, written on
 * request and kept per pull request until it's written again.
 */
export function PullRequestGuide({ pr, detail }: Props) {
  const account = useAccountOf(pr.url).account?.key
  const guide = useQuery({
    ...guideOptions(pr.url),
    meta: { errorTitle: "Couldn’t read the guide" },
  })
  const run = useGuideRun(pr.url)
  // The list can have an older head, so only the host's answer says it moved.
  const head = detail?.headSha ?? guide.data?.headSha ?? pr.headSha
  const isCurrent = guide.data?.headSha === head
  // Lines go to the review only from the diff the pull request has now.
  const diff = useQuery({
    ...pullRequestDiffOptions(pr.url, head, account),
    enabled: Boolean(account) && isCurrent,
  })
  const files = useMemo(
    () => (diff.data === undefined ? undefined : readChange(diff.data).files),
    [diff.data]
  )
  const { addLines } = useAskAgent(pr)
  const canReview =
    detail?.supports.comment === true &&
    (detail.state === "open" || detail.state === "draft")
  const term = pullRequestTerm(pr.host)

  const write = () => void writeGuide(pr.url)
  const stop = () => stopGuide(pr.url)

  if (guide.isPending) return <GuideSkeleton />
  if (guide.error && guide.data === undefined) {
    return (
      <LoadFailed
        className="p-6"
        refetch={guide.refetch}
        title="Couldn’t read the guide"
      >
        The guide isn’t available right now.
      </LoadFailed>
    )
  }
  if (!guide.data) {
    return <GuideStart onStop={stop} onWrite={write} run={run} term={term} />
  }
  return (
    <GuideTour
      files={files}
      guide={guide.data}
      headSha={head}
      onAddLines={addLines}
      onStop={stop}
      onWrite={write}
      review={
        canReview
          ? { isRanged: detail?.supports.lineRanges ?? true }
          : undefined
      }
      run={run}
      url={pr.url}
    />
  )
}
