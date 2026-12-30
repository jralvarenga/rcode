import { readPullRequestUrl } from "@/lib/chat/pull-request-links"

/** The overview, the changed files kept apart, and the review guide. */
export const pullRequestTabs = ["overview", "files", "guide"] as const
export type PullRequestTab = (typeof pullRequestTabs)[number]

interface PullRequestParams {
  owner: string
  repo: string
  number: string
}

/**
 * Where a pull request opens in rcode, from its link. GitHub's keep their
 * address of before, so saved tabs and history go on working; the other
 * hosts' address is their link without `https://`.
 */
export function pullRequestLink(url: string) {
  const address = readPullRequestUrl(url)
  if (address && address.host !== "github") {
    return {
      to: "/pull-requests/$",
      params: { _splat: address.url.slice(SCHEME.length) },
    } as const
  }
  const path = (address?.url ?? url).replace("https://github.com/", "")
  const [owner = "", repo = "", , number = ""] = path.split("/")
  return {
    to: "/pull-requests/$owner/$repo/$number",
    params: { owner, repo, number },
  } as const
}

const SCHEME = "https://"

/** The GitHub link of the pull request an address shows, when it's one. */
export function pullRequestUrl(params: PullRequestParams): string | undefined {
  const { owner, repo, number } = params
  const address = readPullRequestUrl(
    `https://github.com/${owner}/${repo}/pull/${number}`
  )
  return address?.host === "github" ? address.url : undefined
}

/** The link of another host's pull request, from its address in rcode. */
export function pullRequestUrlOf(
  splat: string | undefined
): string | undefined {
  if (!splat) return undefined
  // Azure DevOps' names can have spaces, which a router may hand back decoded.
  const address = readPullRequestUrl(`${SCHEME}${splat.replaceAll(" ", "%20")}`)
  return address && address.host !== "github" ? address.url : undefined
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
