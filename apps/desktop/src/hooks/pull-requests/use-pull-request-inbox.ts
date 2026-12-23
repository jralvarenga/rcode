import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"

import { useHostStatus } from "@/hooks/accounts/use-host-status"
import { pullRequestInboxOptions } from "@/lib/pull-requests/queries"

/** The GitHub account in use, or `undefined` until it's known. */
export function useGithubAccount():
  | { key: string; isSignedIn: boolean }
  | undefined {
  const { data, isError } = useHostStatus("github")
  if (data) {
    const active = data.accounts.find(({ active }) => active)
    return { key: active?.key ?? "signed-out", isSignedIn: Boolean(active) }
  }
  return isError ? { key: "unknown", isSignedIn: false } : undefined
}

/**
 * The GitHub account's pull requests and the ones that wait for its review,
 * read again when another account becomes the active one.
 */
export function usePullRequestInbox() {
  const account = useGithubAccount()?.key
  return useQuery({
    ...pullRequestInboxOptions(account),
    enabled: isTauri() && account !== undefined,
  })
}
