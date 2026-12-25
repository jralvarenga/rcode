import {
  type UseMutationResult,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { useEffect } from "react"

import { agentModelsKey } from "@/hooks/agents/use-agent-models"
import { agentStatusOptions } from "@/hooks/agents/use-agent-status"
import { agentUsageKey } from "@/hooks/agents/use-agent-usage"
import {
  cancelAgentTask,
  fetchAgentTasks,
  onAgentTask,
  startAgentTask,
} from "@/lib/agents/connection"
import { describeTask, taskErrorTitle } from "@/lib/agents/describe-status"
import { agentProviders } from "@/lib/agents/providers"
import { showError } from "@/lib/errors"
import type { AgentTask, AgentTaskKind } from "@/models/agents/connection"
import type { AgentId } from "@/models/chat"

type AgentTasks = Partial<Record<AgentId, AgentTask>>

const TASKS_KEY = ["agent-tasks"]

/**
 * Keeps the task cache in step with the commands running in the background.
 * Mount it once at the app root, so a sign-in that ends while Settings is
 * closed still updates the provider.
 */
export function useAgentTaskEvents(): void {
  const client = useQueryClient()

  useEffect(() => {
    if (!isTauri()) return undefined

    /** Publishes a task to the rows. */
    function show(task: AgentTask): void {
      client.setQueryData<AgentTasks>(TASKS_KEY, (tasks) => ({
        ...tasks,
        [task.id]: task,
      }))
    }

    /**
     * Shows a finished task together with the status it led to. Until then the
     * row stays busy, instead of offering the step that was just done.
     */
    async function finish(task: AgentTask): Promise<void> {
      const options = agentStatusOptions(task.id)
      // A read that began before the task ended would bring the old status.
      await client.cancelQueries({ queryKey: options.queryKey })
      await client.prefetchQuery({ ...options, staleTime: 0 })
      show(task)
      await Promise.all([
        client.invalidateQueries({ queryKey: agentModelsKey(task.id) }),
        client.invalidateQueries({ queryKey: agentUsageKey(task.id) }),
      ])
    }

    const { ready, stop } = onAgentTask((task) => {
      if (task.status === "running") {
        show(task)
        return
      }
      void finish(task)
      if (task.status !== "failed") return
      const owner = agentProviders.find(({ id }) => id === task.id)
      if (owner) {
        showError(describeTask(owner, task), taskErrorTitle(owner, task.kind))
      }
    })
    // Tasks that started before this listener. Events are newer, so they win.
    ready
      .then(fetchAgentTasks)
      .then((earlier) => {
        client.setQueryData<AgentTasks>(TASKS_KEY, (tasks) => ({
          ...Object.fromEntries(earlier.map((task) => [task.id, task])),
          ...tasks,
        }))
      })
      .catch(() => undefined)

    return stop
  }, [client])
}

/** The latest install, update or sign-in of a provider. */
export function useAgentTask(id: AgentId): AgentTask | undefined {
  const { data } = useQuery<AgentTasks>({
    queryKey: TASKS_KEY,
    queryFn: () => ({}),
    enabled: false,
    gcTime: Number.POSITIVE_INFINITY,
  })
  return data?.[id]
}

/** Returns a function that hides the provider's finished task. */
export function useDismissAgentTask(id: AgentId): () => void {
  const client = useQueryClient()
  return () =>
    client.setQueryData<AgentTasks>(TASKS_KEY, (tasks) => ({
      ...tasks,
      [id]: undefined,
    }))
}

/** Starts one of the provider's own commands. */
export function useStartAgentTask(
  id: AgentId
): UseMutationResult<void, Error, AgentTaskKind> {
  return useMutation({
    mutationFn: (kind: AgentTaskKind) => startAgentTask(id, kind),
  })
}

/** Cancels the provider's running command. */
export function useCancelAgentTask(
  id: AgentId
): UseMutationResult<void, Error, void> {
  return useMutation({ mutationFn: () => cancelAgentTask(id) })
}
