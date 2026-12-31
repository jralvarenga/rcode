import {
  type QueryClient,
  type UseMutationResult,
  type UseQueryResult,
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
  fetchAgentKeys,
  removeAgentKey,
  saveAgentKey,
} from "@/lib/agents/connection"
import { noteKeyChange } from "@/lib/agents/key-revision"
import type { AgentKey } from "@/models/agents/connection"
import type { AgentId } from "@/models/chat"

type KeyChange = {
  variable: string
  /** The key itself, or nothing to remove the one saved. */
  value?: string
}

function agentKeysKey(id: AgentId): readonly string[] {
  return ["agent-keys", id]
}

/** The API keys a provider takes, and which ones are saved. */
export function useAgentKeys(id: AgentId): UseQueryResult<AgentKey[]> {
  return useQuery({
    queryKey: agentKeysKey(id),
    queryFn: () => fetchAgentKeys(id),
    enabled: isTauri(),
    meta: { errorTitle: "Couldn’t read your saved API keys" },
    staleTime: Number.POSITIVE_INFINITY,
  })
}

/**
 * Saves or removes a provider's API key. Its sign-in, models and limits are
 * read again, and its chats start their agent again with the next message.
 */
export function useChangeAgentKey(
  id: AgentId
): UseMutationResult<AgentKey[], Error, KeyChange> {
  const client = useQueryClient()
  const change: UseMutationResult<AgentKey[], Error, KeyChange> = useMutation({
    mutationFn: ({ variable, value }) =>
      value === undefined
        ? removeAgentKey(id, variable)
        : saveAgentKey(id, variable, value),
    gcTime: 0,
    meta: { errorTitle: "Couldn’t change the API key" },
    onSuccess: (keys) => {
      client.setQueryData(agentKeysKey(id), keys)
      noteKeyChange(id)
      // Asking the CLI takes seconds, and the key is saved already.
      void readAgain(client, id)
    },
  })
  const { isIdle, isPending, reset } = change

  // A mutation keeps what it was given while anything shows it, and that is
  // the key itself.
  useEffect(() => {
    if (!isIdle && !isPending) reset()
  }, [isIdle, isPending, reset])

  return change
}

/** Reads what a key decides again: the sign-in, then the models and limits. */
async function readAgain(client: QueryClient, id: AgentId): Promise<void> {
  const options = agentStatusOptions(id)
  const rest = [agentModelsKey(id), agentUsageKey(id)]
  // A read that began before the change would bring the old answers.
  await Promise.all(
    [options.queryKey, ...rest].map((queryKey) =>
      client.cancelQueries({ queryKey })
    )
  )
  await client.prefetchQuery({ ...options, staleTime: 0 })
  await Promise.all(
    rest.map((queryKey) => client.invalidateQueries({ queryKey }))
  )
}
