import { parse } from "tldts-icann"

import { codeHosts } from "@/lib/accounts/hosts"
import { isConnectedServer } from "@/lib/accounts/self-hosted"
import { readSelfHostedPullRequest } from "@/lib/chat/pull-request-links"
import { isCitation, siteName } from "@/lib/chat/sources"
import type { HostId } from "@/models/accounts/connection"

type WebLink = {
  site: string
  host?: HostId
  /** A compact replacement for a URL or a citation marker in prose. */
  label?: string
  favicon?: string
}

const forgePaths: Partial<Record<HostId, RegExp>> = {
  github: /^\/([^/]+\/[^/]+?)(?:\.git)?(?:\/pull\/(\d+)(?:\/.*)?)?$/,
  bitbucket:
    /^\/([^/]+\/[^/]+?)(?:\.git)?(?:\/pull-requests\/(\d+)(?:\/.*)?)?$/,
  gitlab:
    /^\/([^/]+(?:\/[^/]+)*?)\/-\/merge_requests\/(\d+)(?:\/.*)?$|^\/([^/]+\/[^/]+?)(?:\.git)?$/,
  origin:
    /^\/(?:codebase\/)?([^/]+\/[^/]+?)(?:\.git)?(?:\/pulls?\/(\d+)(?:\/.*)?)?$/,
  azure: /^\/([^/]+\/[^/]+\/_git\/[^/]+?)(?:\/pullrequest\/(\d+)(?:\/.*)?)?$/,
} satisfies Partial<Record<HostId, RegExp>>

/** `acme/My Platform/web`, from `acme/My%20Platform/_git/web`. */
function azureName(path: string): string {
  const name = path.replace("/_git/", "/")
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}

/** Finds the mark and short label for an HTTP(S) link in a reply. */
export function describeWebLink(href: string, text = ""): WebLink | undefined {
  const site = siteName(href)
  if (!site) return undefined
  const address = readSelfHostedPullRequest(href)
  // Only a server signed in to here: any site can have a /pulls/ path. An
  // agent's own words for the link stay, as with the other hosts.
  if (address && isConnectedServer(address.server)) {
    const replacesText =
      /^(?:https?:\/\/|www\.)/i.test(text) ||
      isCitation(text, href) ||
      /^(?:#|!)\d+$/.test(text)
    return {
      site,
      host: address.host,
      label: replacesText ? `PR #${address.number}` : undefined,
    }
  }
  const url = new URL(href)
  const path = url.pathname.replace(/\/+$/, "")
  const displayUrl = `${site}${path}`
  const hostname = site.replace(/\.$/, "")
  const host =
    hostname === "cursor.com" && /^\/codebase(?:\/|$)/.test(path)
      ? "origin"
      : codeHosts.find(
          ({ hostname: forge }) =>
            hostname === forge || hostname.endsWith(`.${forge}`)
        )?.id
  const [, repo, review, gitlabRepo] =
    (host && forgePaths[host]?.exec(path)) || []
  const shortReview = review && /^(?:#|!)\d+$/.test(text)
  const bareUrl = /^(?:https?:\/\/|www\.)/i.test(text)
  const fallback = bareUrl ? displayUrl : site
  const label =
    bareUrl || isCitation(text, href) || shortReview
      ? review
        ? `${host === "gitlab" ? "MR !" : host === "azure" ? "PR !" : "PR #"}${review}`
        : ((host === "azure" && repo ? azureName(repo) : repo) ??
          gitlabRepo ??
          fallback)
      : undefined

  if (host) return { site, host, label }

  // The lookup receives the public registered domain alone. In particular,
  // keep internal hosts, unique subdomains and the rest of the URL local.
  const { domain, isIcann, isSpecialUse } = parse(hostname, {
    detectSpecialUse: true,
    extractHostname: false,
  })
  const favicon =
    isIcann && !isSpecialUse && domain
      ? `https://icons.duckduckgo.com/ip3/${encodeURIComponent(domain)}.ico`
      : undefined
  return { site, label, favicon }
}
