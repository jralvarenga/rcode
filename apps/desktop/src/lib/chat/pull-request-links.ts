import {
  azureFullName,
  azureRepoUrl,
  isAzureHostname,
  readAzureRepo,
} from "@/lib/pull-requests/azure"
import type { HostId } from "@/models/accounts/connection"
import type { ChatSummary, PullRequestLink } from "@/models/chat"

export interface PullRequestAddress {
  host: HostId
  /** Where it lives: `github.com`, `bitbucket.org`, a GitLab instance's. */
  hostname: string
  /**
   * `owner/name`, `group/subgroup/name` on GitLab, or `org/Project/name` on
   * Azure DevOps, whose names are decoded and can have spaces.
   */
  repository: string
  /** The HTTPS base, including its path on a connected self-hosted server. */
  server?: string
  number: number
  /** Its normal link, without what follows the number. */
  url: string
}

const hostnamePattern =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/
const namePattern = /^[\w.-]+$/
const numberPattern = /^[1-9]\d{0,9}$/

/**
 * Reads a link to a pull request of GitHub, GitLab (gitlab.com or a
 * self-managed instance), Bitbucket Cloud, Origin or Azure DevOps, on any of
 * its tabs. Only
 * https, without a password, a port or `..`; the link may leave out `https://`.
 */
export function readPullRequestUrl(
  text: string
): PullRequestAddress | undefined {
  const trimmed = text.trim()
  if (/\s/.test(trimmed)) return undefined
  const [, scheme, authority, path = ""] =
    trimmed.match(/^(?:([a-z][a-z\d+.-]*):\/\/)?([^/?#]*)([^?#]*)/i) ?? []
  if (scheme !== undefined && scheme.toLowerCase() !== "https") return undefined
  const selfHosted = readSelfHostedPullRequest(trimmed)
  if (selfHosted) return selfHosted
  const hostname = authority?.toLowerCase()
  if (!hostname || !hostnamePattern.test(hostname)) return undefined
  const segments = path.split("/").filter(Boolean)
  if (isAzureHostname(hostname)) return readAzurePath(hostname, segments)
  const isName = (segment: string) =>
    namePattern.test(segment) && !/^\.+$/.test(segment)
  if (!segments.every(isName)) return undefined
  return readPath(hostname, segments)
}

function readPath(
  hostname: string,
  segments: string[]
): PullRequestAddress | undefined {
  /** The number after `mark`, when `mark` is at `from`. */
  const at = (from: number, mark: string) => {
    const number = segments[from + 1]
    return segments[from] === mark && number && numberPattern.test(number)
      ? { number: Number(number) }
      : undefined
  }
  if (hostname === "github.com" || hostname === "www.github.com") {
    const [owner, name] = segments
    const found = at(2, "pull")
    if (!owner || !name || !found) return undefined
    const repository = `${owner}/${name}`
    return {
      host: "github",
      hostname: "github.com",
      repository,
      number: found.number,
      url: `https://github.com/${repository}/pull/${found.number}`,
    }
  }
  if (hostname === "bitbucket.org") {
    const [workspace, name] = segments
    const found = at(2, "pull-requests")
    if (!workspace || !name || !found) return undefined
    const repository = `${workspace}/${name}`
    return {
      host: "bitbucket",
      hostname,
      repository,
      number: found.number,
      url: `https://bitbucket.org/${repository}/pull-requests/${found.number}`,
    }
  }
  if (hostname === "cursor.com" || hostname === "origin.cursor.com") {
    const from = hostname === "cursor.com" ? 1 : 0
    if (from && segments[0] !== "codebase") return undefined
    const [owner, name] = segments.slice(from)
    const found = at(from + 2, "pull")
    if (!owner || !name || !found) return undefined
    return originAddress(`${owner}/${name}`, found.number)
  }
  // Any other host can be a GitLab instance: rcode asks only the ones glab
  // is signed in to.
  const dash = segments.indexOf("-")
  const found = dash >= 2 ? at(dash + 1, "merge_requests") : undefined
  if (!found) return undefined
  const repository = segments.slice(0, dash).join("/")
  return {
    host: "gitlab",
    hostname,
    repository,
    number: found.number,
    url: `https://${hostname}/${repository}/-/merge_requests/${found.number}`,
  }
}

/** `dev.azure.com/{org}/{project}/_git/{name}/pullrequest/{n}`, in any of its forms. */
function readAzurePath(
  hostname: string,
  segments: string[]
): PullRequestAddress | undefined {
  const found = readAzureRepo(hostname, segments)
  const [mark, number] = found?.rest ?? []
  if (
    !found ||
    mark !== "pullrequest" ||
    !number ||
    !numberPattern.test(number)
  ) {
    return undefined
  }
  return {
    host: "azure",
    hostname: "dev.azure.com",
    repository: azureFullName(found.repo),
    number: Number(number),
    url: `${azureRepoUrl(found.repo)}/pullrequest/${number}`,
  }
}

function originAddress(repository: string, number: number): PullRequestAddress {
  return {
    host: "origin",
    hostname: "cursor.com",
    repository,
    number,
    url: `https://cursor.com/codebase/${repository}/pull/${number}`,
  }
}

/**
 * Turns what a person typed into what to ask for: a link, or a number of the
 * folder's repository as `#17` (`!17` on GitLab reads the same).
 */
export function readReference(text: string): string | undefined {
  const number = text.trim().match(/^[#!]?([1-9]\d{0,8})$/)?.[1]
  return number ? `#${number}` : readPullRequestUrl(text)?.url
}

/** Code hosts don't tell upper from lower case in names. */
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

/**
 * The pull request a call is about: the link it gives, or the chat's own. A
 * link must be one rcode reads, so no other address is ever asked.
 */
export function choosePullRequest(
  wanted: string | undefined,
  chat: Pick<ChatSummary, "pullRequests">
): string {
  if (wanted) {
    const address = readPullRequestUrl(wanted)
    if (!address) {
      throw new Error("That isn't a link to a pull request rcode can open.")
    }
    return address.url
  }
  const [linked] = shownLinks(chat)
  if (!linked) {
    throw new Error(
      "This chat has no pull request linked. Give its link in `pullRequest`."
    )
  }
  return linked
}

/** Reads the address for routing. Rust checks the exact base against CLI accounts. */
export function readSelfHostedPullRequest(
  text: string
): PullRequestAddress | undefined {
  const match = /^https:\/\/([a-z\d.-]+(?::[1-9]\d{0,4})?)\/([^?#\s]+)/i.exec(
    text
  )
  if (!match || /\s/.test(text) || text.length > 2000) return undefined
  // A host name has no case; the path keeps its own.
  const authority = match[1]?.toLowerCase()
  const path = match[2]
  if (!authority || !path) return undefined
  const [hostname, port] = authority.split(":")
  if (
    !hostname
      ?.split(".")
      .every((part) => /^[a-z\d](?:[a-z\d-]*[a-z\d])?$/.test(part)) ||
    (port && Number(port) > 65535) ||
    [
      "github.com",
      "www.github.com",
      "gitlab.com",
      "bitbucket.org",
      "cursor.com",
      "origin.cursor.com",
    ].includes(hostname) ||
    isAzureHostname(hostname)
  ) {
    return undefined
  }
  const segments = path.replace(/\/+$/, "").split("/")
  if (
    !segments.every(
      (part) =>
        /^[a-z\d._~][\w.~-]{0,99}$/i.test(part) && part !== "." && part !== ".."
    )
  ) {
    return undefined
  }
  const dc = segments.lastIndexOf("pull-requests")
  const forge = segments.lastIndexOf("pulls")
  const at = dc >= 0 ? dc : forge
  const number = Number(segments[at + 1])
  if (!numberPattern.test(segments[at + 1] ?? "") || number > 0xffffffff)
    return undefined

  const from = dc >= 0 ? at - 4 : at - 2
  if (from < 0) return undefined
  const [first, second, third, fourth] = segments.slice(from, at)
  if (!first || !second) return undefined
  let repository = `${first}/${second}`
  if (dc >= 0) {
    if (third !== "repos" || !fourth) return undefined
    if (first !== "projects" && first !== "users") return undefined
    repository = `${first === "users" ? "~" : ""}${second}/${fourth}`
  }
  const server = `https://${[authority, ...segments.slice(0, from)].join("/")}`
  return {
    host: dc >= 0 ? "bitbucketDataCenter" : "forgejo",
    hostname,
    server,
    repository,
    number,
    url: `${server}/${segments.slice(from, at + 1).join("/")}/${number}`,
  }
}
