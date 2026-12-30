import {
  type UseQueryResult,
  useQueries,
  useQuery,
} from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"

import { agentServersOptions } from "@/hooks/agents/use-agent-extras"
import { useAgentStatuses } from "@/hooks/agents/use-agent-status"
import { agentProviders } from "@/lib/agents/providers"
import { callDesktop } from "@/lib/desktop"
import { type AgentMcpServer, joinServers } from "@/lib/mcp/found"
import { useProjectStore } from "@/lib/projects/store"
import { type FoundServer, foundServerSchema } from "@/models/mcp"

type AgentMcpServers = {
  servers: AgentMcpServer[]
  /** Whether nothing is known yet. */
  isLoading: boolean
  /** The agents still being asked, which can take a while. */
  asking: string[]
  isError: boolean
  refetch: () => Promise<{ error: unknown }>
}

const FILES_FRESH_FOR_MS = 60_000

/** The MCP servers in the agents' own config files. */
export function useFoundServers(): UseQueryResult<FoundServer[]> {
  const projects = useProjectStore((state) => state.projects)
  const folders = projects.flatMap((project) => project.folders)
  return useQuery({
    queryKey: ["found-mcp-servers", folders],
    queryFn: () =>
      callDesktop("found_mcp_servers", { folders }, z.array(foundServerSchema)),
    enabled: isTauri(),
    staleTime: FILES_FRESH_FOR_MS,
    meta: { errorTitle: "Couldn’t read your agents’ MCP servers" },
  })
}

/** Every MCP server the agents have on their own, from their files and CLIs. */
export function useAgentMcpServers(): AgentMcpServers {
  const files = useFoundServers()
  const statuses = useAgentStatuses()
  const answers = useQueries({
    queries: agentProviders.map(({ id }, index) => ({
      ...agentServersOptions(id, undefined),
      enabled: isTauri() && statuses[index]?.data?.installed === true,
    })),
  })
  const listed = agentProviders.flatMap(({ id }, index) => {
    const servers = answers[index]?.data
    return servers ? [{ provider: id, servers }] : []
  })
  return {
    servers: joinServers(files.data ?? [], listed),
    isLoading: files.isLoading,
    asking: agentProviders.flatMap(({ name }, index) =>
      answers[index]?.isLoading ? [name] : []
    ),
    isError: files.isError && !files.data,
    refetch: files.refetch,
  }
}
