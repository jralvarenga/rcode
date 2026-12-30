import { useQueries, useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { useCallback, useEffect, useMemo } from "react"

import {
  useHostStatus,
  useHostStatuses,
  useIsChangingAccount,
} from "@/hooks/accounts/use-host-status"
import { readPullRequestUrl } from "@/lib/chat/pull-request-links"
import { errorMessage, showError } from "@/lib/errors"
import {
  accountFor,
  type PullRequestAccount,
  pullRequestAccounts,
} from "@/lib/pull-requests/accounts"
import { hostName } from "@/lib/pull-requests/hosts"
import {
  type InboxLists,
  inboxStackPlaces,
  mergeInboxes,
  type StackPlace,
} from "@/lib/pull-requests/inbox"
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

/**
 * Cache namespace for data visible to the active GitHub account, for what
 * stays GitHub only, like the worktrees' pull requests.
 */
export function useGithubAccountKey(): string | undefined {
  const account = useGithubAccount()
  return account?.isSignedIn ? account.key : undefined
}

interface PullRequestAccounts {
  accounts: PullRequestAccount[]
  /** Whether every host has said who is signed in, or failed to. */
  isSettled: boolean
}

/**
 * Every account pull requests are read with, as each host answers, so a slow
 * CLI holds back none of the others. GitHub's is left out while it switches,
 * so another account's data never shows.
 */
export function usePullRequestAccounts(): PullRequestAccounts {
  const statuses = useHostStatuses()
  const isSwitching = useIsChangingAccount("github")
  const data = statuses.map(({ data }) => data)
  const isSettled = statuses.every(({ data, isError }) => data || isError)
  const signature = JSON.stringify([data, isSwitching])
  // biome-ignore lint/correctness/useExhaustiveDependencies: the signature stands for `data`
  const accounts = useMemo(
    () =>
      pullRequestAccounts(data).filter(
        ({ host }) => !(isSwitching && host === "github")
      ),
    [signature]
  )
  return { accounts, isSettled: isSettled && !isSwitching }
}

interface AccountOf {
  account: PullRequestAccount | undefined
  /** Whether its host said who is signed in, so `undefined` means nobody. */
  isKnown: boolean
}

/** The account that reads a pull request, from its link. */
export function useAccountOf(url: string | undefined): AccountOf {
  const { accounts, isSettled } = usePullRequestAccounts()
  const address = url ? readPullRequestUrl(url) : undefined
  const account = address ? accountFor(accounts, address) : undefined
  return { account, isKnown: Boolean(account) || isSettled }
}

/** Every account's lists, put together, and how each read went. */
export interface PullRequestInboxes {
  /** The lists of the accounts read so far, `undefined` until one is. */
  data: InboxLists | undefined
  accounts: PullRequestAccount[]
  /** Each account's own read, in the order of `accounts`. */
  inboxes: (PullRequestInbox | undefined)[]
  /** Short sentences from hosts whose lists can't be complete. */
  notices: string[]
  isPending: boolean
  isFetching: boolean
  /** Whether every account failed, so there is nothing to show. */
  hasFailed: boolean
  refetch: () => Promise<{ error: unknown }>
}

/**
 * The pull requests of every signed-in account and the ones that wait for
 * their review, one read per account. A host that fails says so in a toast
 * with a way to retry, and the others show without it.
 */
export function usePullRequestInbox(): PullRequestInboxes {
  const { accounts, isSettled } = usePullRequestAccounts()
  const answers = useQueries({
    queries: accounts.map((account) => ({
      ...pullRequestInboxOptions(account),
      enabled: isTauri(),
      refetchInterval: false as const,
    })),
  })

  const inboxes = answers.map(({ data }) => data)
  const signature = answers.map(({ dataUpdatedAt }) => dataUpdatedAt).join()
  // biome-ignore lint/correctness/useExhaustiveDependencies: the signature stands for `inboxes`
  const data = useMemo(
    () => (inboxes.some(Boolean) ? mergeInboxes(inboxes) : undefined),
    [signature, accounts]
  )

  const failures = answers.map(({ error, data, refetch }, index) => ({
    account: accounts[index],
    message: error && !data ? errorMessage(error) : undefined,
    refetch,
  }))
  const failed = failures
    .map(({ account, message }) => `${account?.key}\n${message ?? ""}`)
    .join("\n")
  // biome-ignore lint/correctness/useExhaustiveDependencies: `failed` stands for `failures`
  useEffect(() => {
    for (const { account, message, refetch } of failures) {
      if (!account || !message) continue
      showError(
        message,
        `Couldn’t read your ${hostName(account.host)} pull requests`,
        {
          id: `pull-request-inbox:${account.key}`,
          action: { label: "Try again", onAction: () => void refetch() },
        }
      )
    }
  }, [failed])

  const refetch = useCallback(async () => {
    const results = await Promise.all(answers.map((answer) => answer.refetch()))
    const isEmpty = results.every(({ data }) => data === undefined)
    return { error: isEmpty ? results.find(({ error }) => error)?.error : null }
  }, [answers])

  const notices = inboxes.flatMap((inbox) => inbox?.notice ?? [])
  return {
    data,
    accounts,
    inboxes,
    notices,
    isPending:
      !data && (!isSettled || answers.some(({ isPending }) => isPending)),
    isFetching: answers.some(({ isFetching }) => isFetching),
    hasFailed:
      answers.length > 0 && answers.every(({ error, data }) => error && !data),
    refetch,
  }
}

/** Watches the account's inbox for the stack containing this pull request. */
export function usePullRequestStack(url?: string): StackPlace | undefined {
  const { account } = useAccountOf(url)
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
