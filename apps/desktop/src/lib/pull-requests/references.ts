import { readPullRequestUrl } from "@/lib/chat/pull-request-links"
import { readIssueUrl } from "@/lib/issues/links"

/**
 * What a reference can't be inside, in order: a code fence, inline code, a
 * link with its text, an autolink or HTML tag, and a bare address. Then a
 * reference: `!12` or `#12`, not part of a word, path or another reference.
 */
const TOKENS =
  /(?<fence>^[ \t>]*(?<ticks>`{3,}|~{3,})[\s\S]*?(?:^[ \t>]*\k<ticks>[`~]*[ \t]*$|(?![\s\S])))|(?<code>(?<quote>`+)[\s\S]*?\k<quote>)|(?<link>!?\[[^\]\n]*\]\([^)\n]*\))|(?<tag><[^>\n]+>)|(?<address>https?:\/\/\S+)|(?<![\w&/#!.-])(?<mark>[#!])(?<number>[1-9]\d{0,9})\b/gm

/**
 * Links GitLab's `!12` (a merge request) and `#12` (an issue) to the project
 * of the merge request a text belongs to, as GitLab itself shows them. Texts
 * of other hosts stay as they are.
 */
export function linkReferences(markdown: string, url: string): string {
  const address = readPullRequestUrl(url)
  if (address?.host !== "gitlab") return markdown
  const project = `https://${address.hostname}/${address.repository}`
  return markdown.replace(new RegExp(TOKENS), (token, ...rest) => {
    const groups = rest.at(-1) as Record<string, string | undefined>
    const { mark, number } = groups
    if (!mark || !number) return token
    const kind = mark === "!" ? "merge_requests" : "issues"
    return `[${token}](${project}/-/${kind}/${number})`
  })
}

/**
 * Resolves a relative link of a pull request's or an issue's text. GitLab's uploads are
 * written from the project (`/uploads/…`), the rest from the page.
 */
export function resolveRelative(href: string, url: string): string {
  const project = href.startsWith("/uploads/") && gitlabProject(url)
  if (project) return `${project}${href}`
  return new URL(href, url).href
}

/** The project of a merge request or an issue on GitLab. */
function gitlabProject(url: string): string | undefined {
  const request = readPullRequestUrl(url)
  if (request?.host === "gitlab") {
    return `https://${request.hostname}/${request.repository}`
  }
  const issue = readIssueUrl(url)
  if (issue?.tracker !== "gitlab") return undefined
  return `https://${issue.host}/${issue.place}`
}

/** Resolves document links without treating a host's text as a local file path. */
export function resolveDocumentLink(
  href: string,
  base: string
): string | undefined {
  if (/^(?:https?|mailto):/i.test(href)) return href
  if (
    /^[a-z][a-z0-9+.-]*:/i.test(href) ||
    href.startsWith("//") ||
    href.includes("\\")
  )
    return undefined
  try {
    return resolveRelative(href, base)
  } catch {
    return undefined
  }
}
