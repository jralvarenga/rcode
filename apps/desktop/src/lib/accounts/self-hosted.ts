import type { HostStatus } from "@/models/accounts/connection"

type Server = { hostname: string; context?: string }

const reviewServers = new Map<string, Server[]>()

/** Keeps the servers of Forgejo / Gitea and Bitbucket Data Center that work. */
export function rememberReviewServers(status: HostStatus): HostStatus {
  if (status.id === "forgejo" || status.id === "bitbucketDataCenter") {
    reviewServers.set(
      status.id,
      status.accounts
        .filter(({ active, error }) => active && !error)
        .map(({ hostname, context }) => ({ hostname, context }))
    )
  }
  return status
}

/** The servers signed in to here, as their CLIs wrote them. */
export function connectedReviewServers(): string[] {
  return [...reviewServers.values()].flat().map(({ hostname }) => hostname)
}

/** The bkt context that reaches a Bitbucket Data Center server. */
export function contextFor(server: string | undefined): string | undefined {
  if (!server) return undefined
  return reviewServers
    .get("bitbucketDataCenter")
    ?.find(({ hostname }) => sameServer(hostname, server))?.context
}

/**
 * Whether two server addresses are the same: the host name without case,
 * since DNS has none, and the rest exactly, since paths can have case.
 */
export function sameServer(left: string, right: string): boolean {
  const split = (address: string) => {
    const rest = address.replace(/^https:\/\//i, "")
    const slash = rest.indexOf("/")
    return slash < 0
      ? [rest.toLowerCase(), ""]
      : [
          rest.slice(0, slash).toLowerCase(),
          rest.slice(slash).replace(/\/+$/, ""),
        ]
  }
  const [leftHost, leftPath] = split(left)
  const [rightHost, rightPath] = split(right)
  return leftHost === rightHost && leftPath === rightPath
}

/** Whether a server is one signed in to here. */
export function isConnectedServer(server: string | undefined): boolean {
  return (
    server !== undefined &&
    connectedReviewServers().some((known) => sameServer(known, server))
  )
}
