import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { useEffect } from "react"

import {
  useHostStatus,
  useIsChangingAccount,
} from "@/hooks/accounts/use-host-status"
import { issueAccountOf } from "@/lib/issues/accounts"
import { issueAccountsOptions } from "@/lib/issues/queries"
import { queryClient } from "@/lib/query-client"
import type { IssueAccount } from "@/models/issue"

interface IssueAccounts {
  accounts: IssueAccount[]
  /** Whether it's known who is connected, or it couldn't be read. */
  isSettled: boolean
  /** Whether it couldn't be read. */
  hasFailed: boolean
  refetch: () => Promise<{ error: unknown }>
}

const NONE: IssueAccount[] = []
/** The GitHub and GitLab accounts the last list was read with. */
let readWith: string | undefined

/**
 * Every account issues are read with. GitHub's is left out while it switches,
 * so another account's issues never show.
 */
export function useIssueAccounts(): IssueAccounts {
  const isSwitching = useIsChangingAccount("github")
  const github = useHostStatus("github").data?.accounts
  const gitlab = useHostStatus("gitlab").data?.accounts
  const { data, isError, refetch } = useQuery({
    ...issueAccountsOptions,
    enabled: isTauri(),
    select: isSwitching ? withoutGithub : undefined,
  })

  // They sign in and out through their CLIs, which only their status says.
  const signature =
    github && gitlab ? JSON.stringify([github, gitlab]) : undefined
  useEffect(() => {
    if (!signature || signature === readWith) return
    const isFirst = readWith === undefined
    readWith = signature
    if (isFirst) return
    void queryClient.invalidateQueries({
      queryKey: issueAccountsOptions.queryKey,
    })
  }, [signature])

  return {
    accounts: data ?? NONE,
    isSettled: (data !== undefined || isError) && !isSwitching,
    hasFailed: isError && data === undefined,
    refetch,
  }
}

function withoutGithub(accounts: IssueAccount[]): IssueAccount[] {
  return accounts.filter(({ tracker }) => tracker !== "github")
}

interface AccountOf {
  account: IssueAccount | undefined
  /** Whether it's known who is connected, so `undefined` means nobody. */
  isKnown: boolean
}

/** The account that reads an issue, from its link. */
export function useIssueAccountOf(url: string | undefined): AccountOf {
  const { accounts, isSettled } = useIssueAccounts()
  const account = issueAccountOf(accounts, url)
  return { account, isKnown: Boolean(account) || isSettled }
}
