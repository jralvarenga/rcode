import { readPullRequestUrl } from "@/lib/chat/pull-request-links"

/** The overview, and the changed files kept apart on their own. */
export const pullRequestTabs = ["overview", "files"] as const
export type PullRequestTab = (typeof pullRequestTabs)[number]

interface PullRequestParams {
  owner: string
  repo: string
  number: string
}

/** Where a pull request opens in rcode, from its GitHub link. */
export function pullRequestLink(url: string) {
  const path = url.replace("https://github.com/", "").split("/")
  const [owner = "", repo = "", , number = ""] = path
  return {
    to: "/pull-requests/$owner/$repo/$number",
    params: { owner, repo, number },
  } as const
}

/** The GitHub link of the pull request an address shows, when it's one. */
export function pullRequestUrl(params: PullRequestParams): string | undefined {
  const { owner, repo, number } = params
  return readPullRequestUrl(
    `https://github.com/${owner}/${repo}/pull/${number}`
  )?.url
}

// Kept while the app runs, so going back to a tab shows what it showed.
const innerTabs = new Map<string, PullRequestTab>()

export function keepInnerTab(url: string, tab: PullRequestTab): void {
  innerTabs.set(url, tab)
}

/** What a pull request showed last, as its address says it. */
export function readInnerTab(url: string): PullRequestTab | undefined {
  const tab = innerTabs.get(url)
  return tab === "overview" ? undefined : tab
}
