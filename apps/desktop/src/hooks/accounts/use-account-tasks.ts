import {
  type UseMutationResult,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { useEffect } from "react"

import { hostStatusOptions } from "@/hooks/accounts/use-host-status"
import {
  cancelAccountTask,
  fetchAccountTasks,
  onAccountTask,
  startAccountTask,
} from "@/lib/accounts/connection"
import { describeTask, taskErrorTitle } from "@/lib/accounts/describe-host"
import { accountHosts } from "@/lib/accounts/hosts"
import { showError } from "@/lib/errors"
import type {
  AccountId,
  AccountTask,
  AccountTaskKind,
} from "@/models/accounts/connection"

type AccountTasks = Partial<Record<AccountId, AccountTask>>

const TASKS_KEY = ["account-tasks"]

/**
 * Keeps the task cache in step with the commands running in the background.
 * Mount it once at the app root, so a sign-in that ends while Settings is
 * closed still updates the account menu.
 */
export function useAccountTaskEvents(): void {
  const client = useQueryClient()

  useEffect(() => {
    if (!isTauri()) return undefined

    /** Publishes a task to its host. */
    function show(task: AccountTask): void {
      client.setQueryData<AccountTasks>(TASKS_KEY, (tasks) => ({
        ...tasks,
        [task.id]: task,
      }))
    }

    /** Shows a finished task together with the accounts it led to. */
    async function finish(task: AccountTask): Promise<void> {
      const options = hostStatusOptions(task.id)
      await client.cancelQueries({ queryKey: options.queryKey })
      await client.prefetchQuery({ ...options, staleTime: 0 })
      show(task)
    }

    const { ready, stop } = onAccountTask((task) => {
      if (task.status === "running") {
        show(task)
        return
      }
      void finish(task)
      if (task.status !== "failed") return
      const owner = accountHosts.find(({ id }) => id === task.id)
      if (owner) {
        showError(describeTask(owner, task), taskErrorTitle(owner, task.kind))
      }
    })
    // Tasks that started before this listener. Events are newer, so they win.
    ready
      .then(fetchAccountTasks)
      .then((earlier) => {
        client.setQueryData<AccountTasks>(TASKS_KEY, (tasks) => ({
          ...Object.fromEntries(earlier.map((task) => [task.id, task])),
          ...tasks,
        }))
      })
      .catch(() => undefined)

    return stop
  }, [client])
}

/** The latest install or sign-in of a host. */
export function useAccountTask(id: AccountId): AccountTask | undefined {
  const { data } = useQuery<AccountTasks>({
    queryKey: TASKS_KEY,
    queryFn: () => ({}),
    enabled: false,
    gcTime: Number.POSITIVE_INFINITY,
  })
  return data?.[id]
}

/** Returns a function that hides the host's finished task. */
export function useDismissAccountTask(id: AccountId): () => void {
  const client = useQueryClient()
  return () =>
    client.setQueryData<AccountTasks>(TASKS_KEY, (tasks) => ({
      ...tasks,
      [id]: undefined,
    }))
}

/** Starts one of the host's own commands. */
export function useStartAccountTask(
  id: AccountId
): UseMutationResult<void, Error, AccountTaskKind> {
  return useMutation({
    mutationFn: (kind: AccountTaskKind) => startAccountTask(id, kind),
  })
}

/** Cancels the host's running command. */
export function useCancelAccountTask(
  id: AccountId
): UseMutationResult<void, Error, void> {
  return useMutation({ mutationFn: () => cancelAccountTask(id) })
}
