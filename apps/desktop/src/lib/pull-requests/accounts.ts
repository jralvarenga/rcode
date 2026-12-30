import { sameServer } from "@/lib/accounts/self-hosted"
import { readPullRequestUrl } from "@/lib/chat/pull-request-links"
import type { HostId, HostStatus } from "@/models/accounts/connection"

/** A signed-in account whose pull requests rcode reads. */
export type PullRequestAccount = {
  host: HostId
  /** Where it signed in: `github.com`, `gitlab.com`, an instance's. */
  hostname: string
  /** What its data is kept under, so another account's never shows. */
  key: string
  login: string | null
}

/**
 * The accounts pull requests are read with: GitHub's active one, and every
 * signed-in one of the other hosts, one per instance since glab keeps one per
 * instance. Accounts whose sign-in failed are left out, like signed-out ones.
 */
export function pullRequestAccounts(
  statuses: readonly (HostStatus | undefined)[]
): PullRequestAccount[] {
  const found = new Map<string, PullRequestAccount>()
  for (const status of statuses) {
    if (!status || status.id === "onepassword") continue
    for (const account of status.accounts) {
      if (!account.active || account.error) continue
      // A self-hosted server's address keeps its path's case, which can matter.
      const hostname =
        status.id === "forgejo" || status.id === "bitbucketDataCenter"
          ? account.hostname
          : account.hostname.toLowerCase()
      const place = `${status.id}:${hostname}`
      // bkt can keep several under aliases; its CLI reads with one of them.
      if (found.has(place)) continue
      found.set(place, {
        host: status.id,
        hostname,
        key: `${place}:${account.key}`,
        login: account.login,
      })
    }
  }
  return [...found.values()]
}

/**
 * The account that reads a pull request of a host. GitLab's is the one of its
 * instance, a self-hosted server's the one of its address (the host name
 * without case, the path with it); the other hosts have a single place.
 */
export function accountFor(
  accounts: readonly PullRequestAccount[],
  {
    host,
    hostname,
    server,
  }: { host: HostId; hostname: string; server?: string }
): PullRequestAccount | undefined {
  return accounts.find(
    (account) =>
      account.host === host &&
      (server
        ? sameServer(account.hostname, server)
        : host !== "gitlab" || account.hostname === hostname.toLowerCase())
  )
}

/** The key of the account that reads a pull request, from its link. */
export function accountKeyOf(
  accounts: readonly PullRequestAccount[],
  url: string
): string | undefined {
  const address = readPullRequestUrl(url)
  return address ? accountFor(accounts, address)?.key : undefined
}

/** What the account kept data is under: the GitHub one's, as before. */
export function legacyAccountKey(githubKey: string): string {
  return `github:github.com:${githubKey}`
}

/**
 * What a `pull_requests` lookup is kept under: a link's account, or every
 * account for a folder's branch or number, since its host comes from the
 * folder's remote. `undefined` when no account can read it.
 */
export function lookupAccount(
  accounts: readonly PullRequestAccount[],
  folder: string | undefined,
  wanted: string
): string | undefined {
  if (!folder) return accountKeyOf(accounts, wanted)
  if (!accounts.length) return undefined
  return accounts
    .map(({ key }) => key)
    .sort()
    .join(",")
}
