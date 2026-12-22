import { useQueries } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"

import { agentStatusOptions } from "@/hooks/agents/use-agent-status"
import { fetchAgentModels } from "@/lib/agents/connection"
import { agentProviders } from "@/lib/agents/providers"
import type { AgentId, ChatModel } from "@/models/chat"

const FRESH_FOR_MS = 10 * 60_000

export type AgentModels = {
  id: AgentId
  state: "loading" | "ready" | "notInstalled" | "signedOut" | "failed"
  models: ChatModel[]
}

/** Cache key of a provider's models, or of all of them without an id. */
export function agentModelsKey(id?: AgentId): readonly string[] {
  return id ? ["agent-models", id] : ["agent-models"]
}

/**
 * Lists the models of every provider, read from its CLI. A provider that
 * isn't installed or signed in has none, and its `state` says why.
 */
export function useAgentModels(): AgentModels[] {
  const enabled = isTauri()
  const statuses = useQueries({
    queries: agentProviders.map(({ id }) => ({
      ...agentStatusOptions(id),
      enabled,
      // Settings keeps the status live. Here it only decides what to list.
      staleTime: FRESH_FOR_MS,
    })),
  })
  const results = useQueries({
    queries: agentProviders.map(({ id }, index) => {
      const status = statuses[index]?.data
      return {
        queryKey: agentModelsKey(id),
        queryFn: () => fetchAgentModels(id),
        enabled: status?.installed === true && status.auth !== "signedOut",
        staleTime: FRESH_FOR_MS,
      }
    }),
  })

  return agentProviders.map(({ id }, index) => {
    const status = statuses[index]
    const result = results[index]
    if (!enabled || status?.isError) return { id, state: "failed", models: [] }
    if (!status?.data) return { id, state: "loading", models: [] }
    if (!status.data.installed) return { id, state: "notInstalled", models: [] }
    if (status.data.auth === "signedOut") {
      return { id, state: "signedOut", models: [] }
    }
    if (result?.data) return { id, state: "ready", models: result.data }
    return { id, state: result?.isError ? "failed" : "loading", models: [] }
  })
}

/**
 * The model to start with: the default of the first provider that has one.
 * Waits for the providers before it, so the choice doesn't jump around.
 */
export function pickDefaultModel(agents: AgentModels[]): ChatModel | undefined {
  for (const { state, models } of agents) {
    if (state === "loading") return undefined
    const model = models.find(({ isDefault }) => isDefault) ?? models[0]
    if (model) return model
  }
  return undefined
}
