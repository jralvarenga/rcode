import { useQueries } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { useCallback, useEffect, useMemo } from "react"

import { useIssueAccounts } from "@/hooks/issues/use-issue-accounts"
import { errorMessage, showError } from "@/lib/errors"
import { issueAccountKey } from "@/lib/issues/accounts"
import { type IssueLists, mergeIssueInboxes } from "@/lib/issues/inbox"
import { issueInboxOptions } from "@/lib/issues/queries"
import { trackerName, trackerWords } from "@/lib/issues/trackers"
import type { IssueAccount } from "@/models/issue"

/** Every account's lists, put together, and how the reads went. */
interface IssueInboxes {
  /** The lists of the accounts read so far, `undefined` until one is. */
  data: IssueLists | undefined
  accounts: IssueAccount[]
  /** Short sentences from trackers whose lists can't be complete. */
  notices: string[]
  isPending: boolean
  isFetching: boolean
  /** Whether nothing could be read, so there is nothing to show. */
  hasFailed: boolean
  refetch: () => Promise<{ error: unknown }>
}

/**
 * The issues of every connected tracker, one read per account. One that fails
 * says so in a toast with a way to retry, and the others show without it.
 */
export function useIssueInbox(): IssueInboxes {
  const trackers = useIssueAccounts()
  const { accounts, isSettled } = trackers
  const answers = useQueries({
    queries: accounts.map((account) => ({
      ...issueInboxOptions(account),
      enabled: isTauri(),
    })),
  })

  const inboxes = answers.map(({ data }) => data)
  const signature = answers.map(({ dataUpdatedAt }) => dataUpdatedAt).join()
  // biome-ignore lint/correctness/useExhaustiveDependencies: the signature stands for `inboxes`
  const data = useMemo(
    () => (inboxes.some(Boolean) ? mergeIssueInboxes(inboxes) : undefined),
    [signature, accounts]
  )

  const failures = answers.flatMap(({ error, data, refetch }, index) => {
    const account = accounts[index]
    return error && !data && account
      ? [{ account, message: errorMessage(error), refetch }]
      : []
  })
  const failed = failures
    .map(({ account, message }) => `${issueAccountKey(account)}\n${message}`)
    .join("\n")
  // biome-ignore lint/correctness/useExhaustiveDependencies: `failed` stands for `failures`
  useEffect(() => {
    for (const { account, message, refetch } of failures) {
      const { tracker } = account
      showError(
        message,
        `Couldn’t read your ${trackerName(tracker)} ${trackerWords(tracker).term}s`,
        {
          id: `issue-inbox:${issueAccountKey(account)}`,
          action: { label: "Try again", onAction: () => void refetch() },
        }
      )
    }
  }, [failed])

  const { hasFailed: hasNoAccounts, refetch: refetchAccounts } = trackers
  const refetch = useCallback(async () => {
    if (hasNoAccounts) return refetchAccounts()
    const results = await Promise.all(answers.map((answer) => answer.refetch()))
    const isEmpty = results.every(({ data }) => data === undefined)
    return { error: isEmpty ? results.find(({ error }) => error)?.error : null }
  }, [answers, hasNoAccounts, refetchAccounts])

  return {
    data,
    accounts,
    notices: inboxes.flatMap((inbox) => inbox?.notice ?? []),
    isPending:
      !data && (!isSettled || answers.some(({ isPending }) => isPending)),
    isFetching: answers.some(({ isFetching }) => isFetching),
    hasFailed:
      hasNoAccounts ||
      (answers.length > 0 &&
        answers.every(({ error, data }) => error && !data)),
    refetch,
  }
}
