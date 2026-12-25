import {
  queryOptions,
  type UseQueryResult,
  useIsFetching,
  useQueries,
  useQueryClient,
} from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { useCallback } from "react"

import { fetchAgentStatus } from "@/lib/agents/connection"
import { agentProviders } from "@/lib/agents/providers"
import type { AgentStatus } from "@/models/agents/connection"
import type { AgentId } from "@/models/chat"

export const STATUS_FRESH_FOR_MS = 15_000

/** Cache key of a provider's status, or of all of them without an id. */
export function agentStatusKey(id?: AgentId): readonly string[] {
  return id ? ["agent-status", id] : ["agent-status"]
}

/** How to read a provider's status, for hooks that share its cache. */
export function agentStatusOptions(id: AgentId) {
  return queryOptions<AgentStatus>({
    queryKey: agentStatusKey(id),
    queryFn: () => fetchAgentStatus(id),
    meta: { errorTitle: "Couldn’t check your agents" },
    staleTime: STATUS_FRESH_FOR_MS,
  })
}

/**
 * Reads every provider's connection, each on its own so a slow CLI doesn't
 * hold back the others. They reload when the window regains focus, which
 * picks up a sign-in finished in a terminal.
 */
export function useAgentStatuses(): UseQueryResult<AgentStatus>[] {
  return useQueries({
    queries: agentProviders.map(({ id }) => ({
      ...agentStatusOptions(id),
      enabled: isTauri(),
    })),
  })
}

/** Re-reads the login shell, every provider and its models from scratch. */
export function useRefreshAgents(): {
  isRefreshing: boolean
  refresh: () => Promise<void>
} {
  const client = useQueryClient()
  const isRefreshing = useIsFetching({ queryKey: agentStatusKey() }) > 0
  const refresh = useCallback(async () => {
    await client.cancelQueries({ queryKey: agentStatusKey() })
    await Promise.all(
      agentProviders.map(({ id }) =>
        client.prefetchQuery({
          ...agentStatusOptions(id),
          queryFn: () => fetchAgentStatus(id, true),
          staleTime: 0,
        })
      )
    )
    await client.invalidateQueries({ queryKey: ["agent-models"] })
  }, [client])

  return { isRefreshing, refresh }
}
