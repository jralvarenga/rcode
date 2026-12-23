import type { ChatSummary, PullRequestLink } from "@/models/chat"

const link =
  /^(?:https:\/\/)?github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/([1-9]\d*)(?:[/?#]\S*)?$/i

export interface PullRequestAddress {
  /** The link without what follows the number. */
  url: string
  /** `owner/name`. */
  repository: string
  number: number
}

/** Reads a link to a GitHub pull request, on any of its tabs. */
export function readPullRequestUrl(
  text: string
): PullRequestAddress | undefined {
  const [, owner, name, number] = text.trim().match(link) ?? []
  if (!owner || !name || !number) return undefined
  const repository = `${owner}/${name}`
  return {
    url: `https://github.com/${repository}/pull/${number}`,
    repository,
    number: Number(number),
  }
}

/** Turns what a person typed into what to ask GitHub for: a link or `#17`. */
export function readReference(text: string): string | undefined {
  const number = text.trim().match(/^#?([1-9]\d{0,8})$/)?.[1]
  return number ? `#${number}` : readPullRequestUrl(text)?.url
}

/** GitHub doesn't tell upper from lower case in names. */
export function isSamePullRequest(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

/** Links a pull request, the latest first, or brings back one taken off. */
export function addLink(
  links: readonly PullRequestLink[] = [],
  url: string
): PullRequestLink[] {
  return [
    { url },
    ...links.filter((other) => !isSamePullRequest(other.url, url)),
  ]
}

/** Takes one off, and remembers it so its branch doesn't bring it back. */
export function hideLink(
  links: readonly PullRequestLink[] = [],
  url: string
): PullRequestLink[] {
  return [
    ...links.filter((other) => !isSamePullRequest(other.url, url)),
    { url, isHidden: true },
  ]
}

/** The links of the pull requests a chat shows. */
export function shownLinks({
  pullRequests = [],
}: Pick<ChatSummary, "pullRequests">): string[] {
  return pullRequests.flatMap(({ url, isHidden }) => (isHidden ? [] : url))
}

/** Whether a chat is about a pull request: linked to it, or on its branch. */
export function isAbout(
  chat: Pick<ChatSummary, "pullRequests" | "branch" | "folder">,
  pr: { url: string; headRef: string; repository: string }
): boolean {
  const known = chat.pullRequests?.find(({ url }) =>
    isSamePullRequest(url, pr.url)
  )
  return known ? !known.isHidden : isOnBranch(chat, pr)
}

/** Whether a chat's agent was last on the pull request's branch. */
export function isOnBranch(
  { branch, folder }: Pick<ChatSummary, "branch" | "folder">,
  { headRef, repository }: { headRef: string; repository: string }
): boolean {
  return (
    branch === headRef &&
    folder !== undefined &&
    folder.split(/[\\/]/).filter(Boolean).at(-1)?.toLowerCase() ===
      repository.split("/").at(-1)?.toLowerCase()
  )
}
