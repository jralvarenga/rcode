import { z } from "zod"

import { callDesktop, onDesktopEvent } from "@/lib/desktop"
import {
  type AgentKey,
  type AgentStatus,
  type AgentTask,
  type AgentTaskKind,
  agentKeySchema,
  agentModelSchema,
  agentStatusSchema,
  agentTaskSchema,
  type ConnectionTest,
  connectionTestSchema,
} from "@/models/agents/connection"
import { type UsageLimit, usageLimitSchema } from "@/models/agents/usage"
import type { AgentId, ChatModel } from "@/models/chat"

/**
 * Reads whether a provider's CLI is installed, its version and its sign-in.
 * `refreshEnv` also re-reads the login shell, so a CLI added to `PATH` since
 * launch is found.
 */
export function fetchAgentStatus(
  id: AgentId,
  refreshEnv = false
): Promise<AgentStatus> {
  return callDesktop("agent_status", { id, refreshEnv }, agentStatusSchema)
}

/** Lists every model a provider's CLI offers this account. */
export async function fetchAgentModels(agent: AgentId): Promise<ChatModel[]> {
  const models = await callDesktop(
    "agent_models",
    { id: agent },
    z.array(agentModelSchema)
  )
  return models.map((model) => ({
    ...model,
    id: `${agent}:${model.id}`,
    agent,
    cliId: model.id,
  }))
}

/** Reads a provider's plan limits, or `null` when its CLI doesn't report them. */
export function fetchAgentUsage(id: AgentId): Promise<UsageLimit[] | null> {
  return callDesktop(
    "agent_usage",
    { id },
    z.array(usageLimitSchema).nullable()
  )
}

/** Lists the API keys a provider's CLI takes, and which ones are saved. */
export function fetchAgentKeys(id: AgentId): Promise<AgentKey[]> {
  return callDesktop("agent_keys", { id }, z.array(agentKeySchema))
}

/** Keeps an API key on this computer, for the provider's CLI only (FR-AG-3). */
export function saveAgentKey(
  id: AgentId,
  variable: string,
  value: string
): Promise<AgentKey[]> {
  return callDesktop(
    "save_agent_key",
    { id, variable, value },
    z.array(agentKeySchema)
  )
}

/** Forgets a saved API key, so the CLI goes back to its own sign-in. */
export function removeAgentKey(
  id: AgentId,
  variable: string
): Promise<AgentKey[]> {
  return callDesktop(
    "remove_agent_key",
    { id, variable },
    z.array(agentKeySchema)
  )
}

/** Lists the latest install, update or sign-in of each provider. */
export function fetchAgentTasks(): Promise<AgentTask[]> {
  return callDesktop("agent_tasks", {}, z.array(agentTaskSchema))
}

/** Starts a provider's own install, update or sign-in command (FR-AG-3). */
export async function startAgentTask(
  id: AgentId,
  kind: AgentTaskKind
): Promise<void> {
  await callDesktop("start_agent_task", { id, kind }, agentTaskSchema)
}

/** Stops a provider's running command and everything it spawned. */
export async function cancelAgentTask(id: AgentId): Promise<void> {
  await callDesktop("cancel_agent_task", { id }, z.unknown())
}

/** Opens the provider's agent protocol and closes it, without a prompt. */
export function testAgentConnection(id: AgentId): Promise<ConnectionTest> {
  return callDesktop("test_agent_connection", { id }, connectionTestSchema)
}

/**
 * Calls `onTask` on every task change until `stop` is called. It listens once
 * `ready` resolves.
 */
export function onAgentTask(onTask: (task: AgentTask) => void): {
  ready: Promise<void>
  stop: () => void
} {
  return onDesktopEvent("agent-task", agentTaskSchema, onTask)
}
