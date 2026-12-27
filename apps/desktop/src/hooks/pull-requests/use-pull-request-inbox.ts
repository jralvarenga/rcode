import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { useCallback } from "react"

import {
  useHostStatus,
  useIsChangingAccount,
} from "@/hooks/accounts/use-host-status"
import { inboxStackPlaces, type StackPlace } from "@/lib/pull-requests/inbox"
import { pullRequestInboxOptions } from "@/lib/pull-requests/queries"
import type { PullRequestInbox } from "@/models/pull-request"

/** The GitHub account in use, or `undefined` until it's known. */
export function useGithubAccount():
  | { key: string; isSignedIn: boolean }
  | undefined {
  const { data, isError } = useHostStatus("github")
  const isChanging = useIsChangingAccount("github")
  if (isChanging) return undefined
  if (data) {
    const active = data.accounts.find(({ active }) => active)
    return { key: active?.key ?? "signed-out", isSignedIn: Boolean(active) }
  }
  return isError ? { key: "unknown", isSignedIn: false } : undefined
}

/** Cache namespace for data visible to the active GitHub account. */
export function useGithubAccountKey(): string | undefined {
  const account = useGithubAccount()
  return account?.isSignedIn ? account.key : undefined
}

/**
 * The GitHub account's pull requests and the ones that wait for its review,
 * read again when another account becomes the active one.
 */
export function usePullRequestInbox() {
  const account = useGithubAccountKey()
  return useQuery({
    ...pullRequestInboxOptions(account),
    enabled: isTauri() && account !== undefined,
    refetchInterval: false,
    meta: { errorTitle: "Couldn’t read your pull requests" },
  })
}

/** Watches the account inbox for the stack containing this pull request. */
export function usePullRequestStack(url?: string): StackPlace | undefined {
  const account = useGithubAccountKey()
  const select = useCallback(
    (inbox: PullRequestInbox) =>
      url ? (inboxStackPlaces(inbox).get(url.toLowerCase()) ?? null) : null,
    [url]
  )
  const { data } = useQuery({
    ...pullRequestInboxOptions(account),
    enabled: false,
    refetchInterval: false,
    select,
  })
  return account ? (data ?? undefined) : undefined
}
