import { useQueries } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { useRef } from "react"

import {
  agentStatusOptions,
  STATUS_FRESH_FOR_MS,
} from "@/hooks/agents/use-agent-status"
import { fetchAgentModels } from "@/lib/agents/connection"
import { agentProviders } from "@/lib/agents/providers"
import { resolveEffort } from "@/lib/chat/options"
import type { AgentStatus } from "@/models/agents/connection"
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
      // A connected provider rarely changes. The others are read again soon,
      // to notice a sign-in or an install finished in a terminal.
      staleTime: ({ state }: { state: { data?: AgentStatus } }) =>
        state.data?.auth === "signedIn" ? FRESH_FOR_MS : STATUS_FRESH_FOR_MS,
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

  const agents = agentProviders.map(({ id }, index): AgentModels => {
    const status = statuses[index]
    const result = results[index]
    if (!enabled || status?.isError)
      return { id, state: "failed", models: NONE }
    if (!status?.data) return { id, state: "loading", models: NONE }
    if (!status.data.installed) {
      return { id, state: "notInstalled", models: NONE }
    }
    if (status.data.auth === "signedOut") {
      return { id, state: "signedOut", models: NONE }
    }
    if (result?.data) return { id, state: "ready", models: result.data }
    return { id, state: result?.isError ? "failed" : "loading", models: NONE }
  })
  // The same list while it says the same, so what it's given to can skip.
  const last = useRef(agents)
  if (!isSameAgents(last.current, agents)) last.current = agents
  return last.current
}

const NONE: ChatModel[] = []

/** Whether two lists of providers say the same, model lists by identity. */
function isSameAgents(a: AgentModels[], b: AgentModels[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (agent, index) =>
        agent.id === b[index]?.id &&
        agent.state === b[index]?.state &&
        agent.models === b[index]?.models
    )
  )
}

/**
 * The model to start with: the last one used while its provider still has it,
 * or else the default of the first provider that has one. Waits for the
 * providers before it, so the choice doesn't jump around.
 */
export function pickDefaultModel(
  agents: AgentModels[],
  last?: ChatModel
): ChatModel | undefined {
  const known = last && findAvailableModel(agents, last)
  if (known) return known
  for (const { state, models } of agents) {
    if (state === "loading") return undefined
    const model = models.find(({ isDefault }) => isDefault) ?? models[0]
    if (model) return model
  }
  return undefined
}

/** Finds the current model, using the saved model while its catalog loads. */
export function findAvailableModel(
  agents: AgentModels[],
  model: ChatModel
): ChatModel | undefined {
  const provider = agents.find(({ id }) => id === model.agent)
  if (provider?.state === "loading") return model
  return provider?.models.find(({ id }) => id === model.id)
}

type ModelChoice = { model?: ChatModel; effort?: string }

/** Applies the configured default before the last-used or provider default. */
export function newChatModelChoice(
  agents: AgentModels[],
  configured: ModelChoice | undefined,
  lastUsed: ModelChoice
): ModelChoice {
  const preferred =
    configured?.model && findAvailableModel(agents, configured.model)
  if (preferred) {
    return {
      model: preferred,
      effort: resolveEffort(preferred, configured?.effort),
    }
  }
  const model = pickDefaultModel(agents, lastUsed.model)
  const effort = model?.id === lastUsed.model?.id ? lastUsed.effort : undefined
  return { model, effort: model && resolveEffort(model, effort) }
}
