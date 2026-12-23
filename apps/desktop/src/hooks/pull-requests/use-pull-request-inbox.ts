import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"

import { useHostStatus } from "@/hooks/accounts/use-host-status"
import { pullRequestInboxOptions } from "@/lib/pull-requests/queries"

/**
 * The GitHub account's pull requests and the ones that wait for its review,
 * read again when another account becomes the active one.
 */
export function usePullRequestInbox() {
  const status = useHostStatus("github")
  const account = status.data
    ? (status.data.accounts.find(({ active }) => active)?.key ?? "signed-out")
    : status.isError
      ? "unknown"
      : undefined
  return useQuery({
    ...pullRequestInboxOptions(account),
    enabled: isTauri() && account !== undefined,
  })
}
