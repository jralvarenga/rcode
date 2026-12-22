import { invoke, isTauri } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { z } from "zod"

import {
  type AgentStatus,
  type AgentTask,
  type AgentTaskKind,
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
  return call("agent_status", { id, refreshEnv }, agentStatusSchema)
}

/** Lists every model a provider's CLI offers this account. */
export async function fetchAgentModels(agent: AgentId): Promise<ChatModel[]> {
  const models = await call(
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
  return call("agent_usage", { id }, z.array(usageLimitSchema).nullable())
}

/** Lists the latest install, update or sign-in of each provider. */
export function fetchAgentTasks(): Promise<AgentTask[]> {
  return call("agent_tasks", {}, z.array(agentTaskSchema))
}

/** Starts a provider's own install, update or sign-in command (FR-AG-3). */
export async function startAgentTask(
  id: AgentId,
  kind: AgentTaskKind
): Promise<void> {
  await call("start_agent_task", { id, kind }, agentTaskSchema)
}

/** Stops a provider's running command and everything it spawned. */
export async function cancelAgentTask(id: AgentId): Promise<void> {
  await call("cancel_agent_task", { id }, z.unknown())
}

/** Opens the provider's agent protocol and closes it, without a prompt. */
export function testAgentConnection(id: AgentId): Promise<ConnectionTest> {
  return call("test_agent_connection", { id }, connectionTestSchema)
}

/** Calls `onTask` on every task change until the returned cleanup runs. */
export function onAgentTask(onTask: (task: AgentTask) => void): {
  ready: Promise<void>
  stop: () => void
} {
  let stopped = false
  let unlisten: (() => void) | undefined
  const ready = listen<unknown>("agent-task", ({ payload }) => {
    const parsed = agentTaskSchema.safeParse(payload)
    if (parsed.success && !stopped) onTask(parsed.data)
  }).then((cleanup) => {
    if (stopped) cleanup()
    else unlisten = cleanup
  })

  return {
    ready,
    stop: () => {
      stopped = true
      unlisten?.()
    },
  }
}

async function call<T>(
  command: string,
  args: Record<string, unknown>,
  schema: z.ZodType<T>
): Promise<T> {
  if (!isTauri()) {
    throw new Error("Connecting providers only works in the desktop app.")
  }

  const result = await invoke<unknown>(command, args).catch(
    (error: unknown) => {
      throw error instanceof Error ? error : new Error(String(error))
    }
  )
  const parsed = schema.safeParse(result)
  if (!parsed.success) {
    throw new Error("rcode got a response it didn't understand.")
  }
  return parsed.data
}
