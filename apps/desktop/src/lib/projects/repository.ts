import { readSelfHostedPullRequest } from "@/lib/chat/pull-request-links"
import {
  azureRepoUrl,
  isAzureHostname,
  readAzureRepo,
} from "@/lib/pull-requests/azure"

type Repository = {
  /** What git clones. */
  url: string
  name: string
}

const part = "[\\w.-]+"
const shorthand = new RegExp(`^(${part})/(${part})$`)
/** A page of a repository, such as a file or a pull request. */
const page = /^\/([^/]+)\/([^/]+?)(?:\.git)?(?:\/.*)?$/
const pageHosts = new Set(["github.com", "www.github.com", "bitbucket.org"])

/**
 * Reads what someone pastes to name a repository: `owner/repo` on GitHub, the
 * address of any of its pages, or any https or ssh link git can clone.
 */
export function parseRepository(text: string): Repository | undefined {
  const value = text.trim().replace(/^git clone\s+/, "")
  if (!value || /\s/.test(value)) return undefined

  const short = shorthand.exec(value)
  if (short) return named(`https://github.com/${value}`, short[2])

  // The short ssh form isn't a URL: `git@host:owner/repo.git`.
  if (/^[\w.-]+@[\w.-]+:[^:]+$/.test(value)) {
    return named(value, value.split(/[/:]/).at(-1))
  }

  const link = /^(?:github\.com|gitlab\.com|bitbucket\.org)\//.test(value)
    ? `https://${value}`
    : value
  if (!URL.canParse(link)) return undefined
  const url = new URL(link)
  // Git would keep a password in the folder.
  if (url.password || /%3a/i.test(url.username)) return undefined
  if (url.protocol === "ssh:")
    return named(link, url.pathname.split("/").at(-1))
  if (url.protocol !== "https:") return undefined

  const review = readSelfHostedPullRequest(link)
  if (review?.server) {
    const prefix = review.host === "bitbucketDataCenter" ? "/scm" : ""
    return named(
      `${review.server}${prefix}/${review.repository}.git`,
      review.repository.split("/").at(-1)
    )
  }

  // Azure DevOps' clone link is its repository's page, from any of its pages.
  if (isAzureHostname(url.hostname)) {
    const segments = url.pathname.split("/").filter(Boolean)
    const found = readAzureRepo(url.hostname, segments)
    return found ? named(azureRepoUrl(found.repo), found.repo.name) : undefined
  }
  const match = page.exec(url.pathname)
  if (pageHosts.has(url.hostname)) {
    if (!match) return undefined
    return named(
      `${url.origin}/${match[1]}/${stripGit(match[2])}.git`,
      match[2]
    )
  }
  // GitLab groups can be nested, and its pages come after `/-/`.
  const path = url.pathname.split("/-/")[0]?.replace(/\/+$/, "") ?? ""
  if (path.split("/").length < 3) return undefined
  url.pathname = path
  url.search = ""
  url.hash = ""
  return named(url.href, path.split("/").at(-1))
}

/** Whether pasted text can only be a repository, never a project's name. */
export function isRepositoryLink(text: string): boolean {
  return /^(?:git clone |https:\/\/|ssh:\/\/|git@)/.test(text.trim())
    ? Boolean(parseRepository(text))
    : false
}

function named(url: string, last: string | undefined): Repository | undefined {
  const name = stripGit(last)
  return name && !/^\.+$/.test(name) ? { url, name } : undefined
}

function stripGit(name = ""): string {
  return name.replace(/\.git$/, "")
}
