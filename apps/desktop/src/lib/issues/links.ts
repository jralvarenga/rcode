import {
  decodeName,
  encodeName,
  isAzureHostname,
  isAzureName,
  isOrganization,
} from "@/lib/pull-requests/azure"
import type { TrackerId } from "@/models/issue"

export interface IssueAddress {
  tracker: TrackerId
  /** Which account reads it: `github.com`, a GitLab instance, a Jira site. */
  host: string
  /** The repository on GitHub and GitLab, or the workspace, when it's there. */
  place: string
  key: string
  /** Its normal link, without what follows the key. */
  url: string
}

const SCHEME = "https://"
const hostnamePattern =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/
const namePattern = /^[\w.-]+$/
const numberPattern = /^[1-9]\d{0,17}$/
const keyPattern = /^[a-z][\w-]*-[1-9]\d{0,17}$/i
const taskPattern = /^[a-z\d]{3,24}$/i

/**
 * Reads a link to an issue of GitHub, GitLab (gitlab.com or a self-managed
 * instance), Linear, Jira Cloud, ClickUp or Azure DevOps, the same ones
 * `link.rs` accepts.
 * Only https, without a password, a port or `..`; the link may leave out
 * `https://`.
 */
export function readIssueUrl(text: string): IssueAddress | undefined {
  const trimmed = text.trim()
  if (/\s/.test(trimmed)) return undefined
  const [, scheme, authority, path = ""] =
    trimmed.match(/^(?:([a-z][a-z\d+.-]*):\/\/)?([^/?#]*)([^?#]*)/i) ?? []
  if (scheme !== undefined && scheme.toLowerCase() !== "https") return undefined
  const host = authority?.toLowerCase()
  if (!host || !hostnamePattern.test(host)) return undefined
  const segments = path.split("/").filter(Boolean)
  // Azure's projects can have spaces, so its links are read on their own.
  if (isAzureHostname(host)) return readAzure(host, segments)
  const isName = (part: string) => namePattern.test(part) && !/^\.+$/.test(part)
  if (!segments.every(isName)) return undefined
  return readPath(host, segments)
}

function readPath(host: string, parts: string[]): IssueAddress | undefined {
  const [first = "", second = "", third = "", fourth = ""] = parts
  if (host === "github.com" || host === "www.github.com") {
    if (third !== "issues" || !numberPattern.test(fourth)) return undefined
    const place = `${first}/${second}`
    return {
      tracker: "github",
      host: "github.com",
      place,
      key: fourth,
      url: `${SCHEME}github.com/${place}/issues/${fourth}`,
    }
  }
  if (host === "linear.app") {
    if (second !== "issue" || !keyPattern.test(third)) return undefined
    const key = third.toUpperCase()
    const url = `${SCHEME}${host}/${first}/issue/${key}`
    return { tracker: "linear", host, place: first, key, url }
  }
  if (host === "app.clickup.com") return readClickup(host, parts)
  if (host.endsWith(".atlassian.net")) {
    if (first !== "browse" || !keyPattern.test(second)) return undefined
    const key = second.toUpperCase()
    const url = `${SCHEME}${host}/browse/${key}`
    return { tracker: "jira", host, place: "", key, url }
  }
  // Any other host can be a GitLab instance: rcode asks only the ones glab
  // is signed in to.
  const dash = parts.indexOf("-")
  const kind = parts[dash + 1]
  const key = parts[dash + 2]
  if (dash < 2 || !key || !numberPattern.test(key)) return undefined
  if (kind !== "issues" && kind !== "work_items") return undefined
  const place = parts.slice(0, dash).join("/")
  const url = `${SCHEME}${host}/${place}/-/issues/${key}`
  return { tracker: "gitlab", host, place, key, url }
}

/** `/t/<task>`, `/<workspace>/t/<task>` or `/t/<workspace>/<custom id>`. */
function readClickup(host: string, parts: string[]): IssueAddress | undefined {
  const [first = "", second = "", third = ""] = parts
  if (first === "t" && parts.length === 3) {
    if (!numberPattern.test(second) || !keyPattern.test(third)) return undefined
    const key = third.toUpperCase()
    const url = `${SCHEME}${host}/t/${second}/${key}`
    return { tracker: "clickup", host, place: second, key, url }
  }
  const isShort = first === "t" && parts.length === 2
  const isLong =
    second === "t" && parts.length === 3 && numberPattern.test(first)
  const key = isShort ? second : isLong ? third : ""
  if (!taskPattern.test(key)) return undefined
  const url = `${SCHEME}${host}/t/${key}`
  return { tracker: "clickup", host, place: "", key, url }
}

/**
 * `dev.azure.com/{org}/{project}/_workitems/edit/{id}`, or the older
 * `{org}.visualstudio.com/{project}/_workitems/edit/{id}`, normalized to
 * dev.azure.com. The place is the organization and the project, decoded.
 */
function readAzure(host: string, parts: string[]): IssueAddress | undefined {
  let organization: string
  let rest: string[]
  if (host === "dev.azure.com") {
    organization = parts[0] ?? ""
    rest = parts.slice(1)
  } else {
    const name = host.match(/^([^.]+)\.visualstudio\.com$/)?.[1]
    if (!name) return undefined
    organization = name
    const first = parts[0]?.toLowerCase()
    const isCollection =
      parts[2] === "_workitems" &&
      (first === name || first === "defaultcollection")
    rest = isCollection ? parts.slice(1) : parts
  }
  const [rawProject = "", workItems, edit, key = ""] = rest
  if (workItems !== "_workitems" || edit !== "edit") return undefined
  const project = decodeName(rawProject)
  const isValid =
    project !== undefined &&
    isOrganization(organization) &&
    isAzureName(project) &&
    /^[1-9]\d{0,9}$/.test(key)
  if (!isValid) return undefined
  const url = `${SCHEME}dev.azure.com/${organization}/${encodeName(project)}/_workitems/edit/${key}`
  const place = `${organization}/${project}`
  return { tracker: "azure", host: "dev.azure.com", place, key, url }
}

/** An issue's normal link, which rcode knows it by. */
export function shortIssueUrl(url: string): string {
  return readIssueUrl(url)?.url ?? url
}

/** Trackers don't tell upper from lower case in names and keys. */
export function isSameIssue(a: string, b: string): boolean {
  const normal = (url: string) => shortIssueUrl(url).toLowerCase()
  return normal(a) === normal(b)
}

/** Where an issue opens in rcode: its link without `https://`. */
export function issueLink(url: string) {
  const link = shortIssueUrl(url)
  return {
    to: "/issues/$",
    params: { _splat: link.slice(SCHEME.length) },
  } as const
}

/** The link of the issue an address of rcode shows, when it's one. */
export function issueUrlOf(splat: string | undefined): string | undefined {
  return splat ? readIssueUrl(`${SCHEME}${splat}`)?.url : undefined
}

/** Links an issue to a chat, the latest first. */
export function addIssue(
  links: readonly string[] | undefined,
  url: string
): string[] {
  return [url, ...removeIssue(links, url)]
}

export function removeIssue(
  links: readonly string[] | undefined,
  url: string
): string[] {
  return (links ?? []).filter((other) => !isSameIssue(other, url))
}
