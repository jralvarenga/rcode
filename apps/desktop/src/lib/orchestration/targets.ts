import {
  agentModelsKey,
  newChatModelChoice,
} from "@/hooks/agents/use-agent-models"
import { agentStatusOptions } from "@/hooks/agents/use-agent-status"
import { fetchAgentModels } from "@/lib/agents/connection"
import { agentProviders } from "@/lib/agents/providers"
import { agentNames, resolveEffort } from "@/lib/chat/options"
import { usePreferences } from "@/lib/chat/preferences"
import { settingsFor } from "@/lib/projects/settings"
import { queryClient } from "@/lib/query-client"
import type { Access, AgentId, ChatModel, Prompt } from "@/models/chat"

const FRESH_FOR_MS = 10 * 60_000

/** Who an agent wants the work done by. Whatever it leaves out is chosen. */
export type Target = { provider?: AgentId; model?: string; effort?: string }

/** The model, effort and access a chat's agent works with. */
export type Choice = Pick<Prompt, "model" | "effort" | "access">

type Provider = { id: AgentId; models: ChatModel[]; problem?: string }

/** Reads whether a provider can be used, and its models, from its CLI. */
export async function readProvider(id: AgentId): Promise<Provider> {
  try {
    const status = await queryClient.fetchQuery({
      ...agentStatusOptions(id),
      staleTime: FRESH_FOR_MS,
    })
    if (!status.installed) {
      return { id, models: [], problem: "It isn't installed." }
    }
    if (status.auth === "signedOut") {
      return { id, models: [], problem: "It isn't signed in." }
    }
    const models = await queryClient.fetchQuery({
      queryKey: agentModelsKey(id),
      queryFn: () => fetchAgentModels(id),
      staleTime: FRESH_FOR_MS,
    })
    return { id, models }
  } catch {
    return { id, models: [], problem: "Its CLI didn't answer." }
  }
}

export function readProviders(): Promise<Provider[]> {
  return Promise.all(agentProviders.map(({ id }) => readProvider(id)))
}

/**
 * Works out the model a task runs on: the asking agent's own unless it names
 * another. One that isn't there is an error, never swapped for another.
 */
export async function chooseModel(
  { provider, model: wanted, effort }: Target,
  own: Choice,
  /** Where it works, whose project can choose the default model. */
  folder?: string
): Promise<Pick<Choice, "model" | "effort">> {
  const agent = provider ?? own.model.agent
  if (agent === own.model.agent && !wanted) {
    return {
      model: own.model,
      effort: pickEffort(own.model, effort, own.effort),
    }
  }
  return chooseListedModel(agent, wanted, effort, folder)
}

/** Picks a model a provider's CLI lists, the person's default without one. */
export async function chooseListedModel(
  agent: AgentId,
  wanted?: string,
  effort?: string,
  folder?: string
): Promise<Pick<Choice, "model" | "effort">> {
  const { models, problem } = await readProvider(agent)
  if (problem) throw new Error(`${agentNames[agent]} can't be used. ${problem}`)
  const model = wanted
    ? findModel(models, wanted)
    : newChatModelChoice(
        [{ id: agent, state: "ready", models }],
        settingsFor(folder).newChatDefault,
        usePreferences.getState()
      ).model
  if (!model) {
    const names = models.map(({ cliId }) => cliId).join(", ")
    throw new Error(
      `${agentNames[agent]} has no model ${JSON.stringify(wanted ?? "")}. It has: ${names || "none"}.`
    )
  }
  return { model, effort: pickEffort(model, effort) }
}

function findModel(
  models: readonly ChatModel[],
  wanted: string
): ChatModel | undefined {
  const name = wanted.trim().toLowerCase()
  return models.find(({ cliId, id, name: shown }) =>
    [cliId, id, shown].some((known) => known.toLowerCase() === name)
  )
}

function pickEffort(
  model: ChatModel,
  wanted: string | undefined,
  own?: string
): string | undefined {
  if (wanted && !model.efforts.some(({ id }) => id === wanted)) {
    const efforts = model.efforts.map(({ id }) => id).join(", ")
    throw new Error(
      `${model.name} has no effort ${JSON.stringify(wanted)}. It has: ${efforts || "none"}.`
    )
  }
  return resolveEffort(model, wanted ?? own)
}

const levels: readonly Access[] = ["ask", "edits", "full"]

/** The lower of two access levels. */
export function lowestAccess(a: Access, b: Access): Access {
  return levels[Math.min(levels.indexOf(a), levels.indexOf(b))] ?? "ask"
}

/** What a task may do: as much as the agent that asks, or less when it says. */
export function chooseAccess(wanted: Access | undefined, own: Access): Access {
  if (wanted && lowestAccess(wanted, own) !== wanted) {
    throw new Error(
      `You have ${JSON.stringify(own)} access, so you can't give ${JSON.stringify(wanted)}. Only the person can.`
    )
  }
  return wanted ?? own
}
