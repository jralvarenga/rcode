import {
  queryOptions,
  type UseMutationResult,
  type UseQueryResult,
  useIsFetching,
  useIsMutating,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { useCallback } from "react"

import {
  fetchHostStatus,
  signOutAccount,
  switchAccount,
} from "@/lib/accounts/connection"
import { accountHosts } from "@/lib/accounts/hosts"
import type { AccountId, HostStatus } from "@/models/accounts/connection"

const STATUS_KEY = "host-status"
const FRESH_FOR_MS = 15_000

/** How to read a host's status, for hooks that share its cache. */
export function hostStatusOptions(id: AccountId) {
  return queryOptions<HostStatus>({
    queryKey: [STATUS_KEY, id],
    queryFn: () => fetchHostStatus(id),
    meta: { errorTitle: "Couldn’t check your accounts" },
    staleTime: FRESH_FOR_MS,
  })
}

/** Reads one host. It reloads when the window regains focus. */
export function useHostStatus(id: AccountId): UseQueryResult<HostStatus> {
  return useQuery({ ...hostStatusOptions(id), enabled: isTauri() })
}

/** Reads every host, each on its own so a slow CLI doesn't hold back others. */
export function useHostStatuses(): UseQueryResult<HostStatus>[] {
  return useQueries({
    queries: accountHosts.map(({ id }) => ({
      ...hostStatusOptions(id),
      enabled: isTauri(),
    })),
  })
}

/** Re-reads the login shell and every host from scratch. */
export function useRefreshHosts(): {
  isRefreshing: boolean
  refresh: () => Promise<void>
} {
  const client = useQueryClient()
  const isRefreshing = useIsFetching({ queryKey: [STATUS_KEY] }) > 0
  const refresh = useCallback(async () => {
    await client.cancelQueries({ queryKey: [STATUS_KEY] })
    await Promise.all(
      accountHosts.map(({ id }) =>
        client.prefetchQuery({
          ...hostStatusOptions(id),
          queryFn: () => fetchHostStatus(id, true),
          staleTime: 0,
        })
      )
    )
  }, [client])

  return { isRefreshing, refresh }
}

/** Switches the account a host's CLI uses, by its key. */
export function useSwitchAccount(
  id: AccountId
): UseMutationResult<HostStatus, Error, string> {
  return useAccountChange(id, switchAccount)
}

/** Signs a host's CLI out of an account, by its key. */
export function useSignOutAccount(
  id: AccountId
): UseMutationResult<HostStatus, Error, string> {
  return useAccountChange(id, signOutAccount)
}

export function accountChangeKey(id: AccountId): readonly string[] {
  return ["account-change", id]
}

/** Whether an account of this host is being switched or signed out. */
export function useIsChangingAccount(id: AccountId): boolean {
  return useIsMutating({ mutationKey: accountChangeKey(id) }) > 0
}

function useAccountChange(
  id: AccountId,
  change: (id: AccountId, key: string) => Promise<HostStatus>
): UseMutationResult<HostStatus, Error, string> {
  const client = useQueryClient()
  const { queryKey } = hostStatusOptions(id)

  return useMutation({
    mutationKey: accountChangeKey(id),
    mutationFn: (key: string) => change(id, key),
    onSuccess: async (status) => {
      // A read that began before the change would bring the old accounts back.
      await client.cancelQueries({ queryKey })
      client.setQueryData(queryKey, status)
    },
    // The list may be what's wrong, such as an account that is gone.
    onError: () => void client.invalidateQueries({ queryKey }),
  })
}
