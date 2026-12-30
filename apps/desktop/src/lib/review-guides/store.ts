import { queryOptions } from "@tanstack/react-query"
import { z } from "zod"
import { create } from "zustand"

import { readPullRequestUrl } from "@/lib/chat/pull-request-links"
import { callDesktop } from "@/lib/desktop"
import { queryClient } from "@/lib/query-client"
import { type ReviewGuide, reviewGuideSchema } from "@/models/review-guide"

/** A guide being written, or the last try that failed. */
export type GuideRun =
  | { status: "writing"; startedAt: number }
  | { status: "failed"; failedAt: number; error: string }

/**
 * Runs by pull request. They live outside the page, so leaving it stops
 * nothing, and in memory only: one cut off by a quit just isn't there.
 */
export const useGuideRuns = create<{ runs: Record<string, GuideRun> }>(() => ({
  runs: {},
}))

/** How a pull request's guide is known, whatever case its link has. */
export function guideKey(url: string): string {
  return (readPullRequestUrl(url)?.url ?? url).toLowerCase()
}

export function readGuideRun(url: string): GuideRun | undefined {
  return useGuideRuns.getState().runs[guideKey(url)]
}

export function useGuideRun(url: string): GuideRun | undefined {
  return useGuideRuns(({ runs }) => runs[guideKey(url)])
}

export function setGuideRun(url: string, run: GuideRun | undefined): void {
  const { [guideKey(url)]: _, ...others } = useGuideRuns.getState().runs
  useGuideRuns.setState({
    runs: run ? { ...others, [guideKey(url)]: run } : others,
  })
}

/** The guide kept for a pull request, or `null` when it has none. */
export function guideOptions(url: string) {
  const key = guideKey(url)
  return queryOptions({
    queryKey: ["review-guide", key],
    queryFn: async (): Promise<ReviewGuide | null> => {
      const kept = await callDesktop(
        "load_pull_request_guide",
        { url: key },
        z.string().nullable()
      )
      return kept === null ? null : readKept(kept)
    },
    staleTime: Number.POSITIVE_INFINITY,
  })
}

/** One kept by another version of rcode that doesn't fit is none. */
function readKept(kept: string): ReviewGuide | null {
  try {
    const read = reviewGuideSchema.safeParse(JSON.parse(kept))
    return read.success ? read.data : null
  } catch {
    return null
  }
}

/** Keeps a guide on this computer, in place of the one before. */
export async function saveGuide(guide: ReviewGuide): Promise<void> {
  const key = guideKey(guide.url)
  await callDesktop(
    "save_pull_request_guide",
    { url: key, data: JSON.stringify(guide) },
    z.null()
  )
  queryClient.setQueryData(guideOptions(key).queryKey, guide)
}

/** Reads the kept guide, from what was read already when it's there. */
export function readGuide(url: string): Promise<ReviewGuide | null> {
  return queryClient.fetchQuery(guideOptions(url))
}
