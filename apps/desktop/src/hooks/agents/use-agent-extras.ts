import { queryOptions, useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import { agentExtrasSchema, agentServerSchema } from "@/models/agents/extras"
import type { AgentId } from "@/models/chat"

const FRESH_FOR_MS = 5 * 60_000

/** The skills and plugins a provider's CLI has in a folder. */
export function agentExtrasOptions(id: AgentId, folder: string | undefined) {
  return queryOptions({
    queryKey: ["agent-extras", id, folder ?? null],
    queryFn: () =>
      callDesktop(
        "agent_extras",
        { id, folder: folder ?? null },
        agentExtrasSchema
      ),
    staleTime: FRESH_FOR_MS,
    meta: { errorTitle: "Couldn’t read the skills and plugins" },
  })
}

export function useAgentExtras(
  id: AgentId | undefined,
  folder: string | undefined,
  enabled = true
) {
  return useQuery({
    ...agentExtrasOptions(id ?? "claude", folder),
    enabled: enabled && Boolean(id) && isTauri(),
  })
}

/** Its MCP servers, which some CLIs connect to one by one to list them. */
export function agentServersOptions(
  id: AgentId | undefined,
  folder: string | undefined
) {
  return queryOptions({
    queryKey: ["agent-servers", id, folder ?? null],
    queryFn: () =>
      callDesktop(
        "agent_servers",
        { id, folder: folder ?? null },
        z.array(agentServerSchema)
      ),
    staleTime: FRESH_FOR_MS,
    meta: { errorTitle: "Couldn’t read the MCP servers" },
  })
}

export function useAgentServers(
  id: AgentId | undefined,
  folder: string | undefined,
  enabled: boolean
) {
  return useQuery({
    ...agentServersOptions(id, folder),
    enabled: enabled && Boolean(id) && isTauri(),
  })
}
