import {
  queryOptions,
  type UseQueryResult,
  useQuery,
} from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"

import { fetchAgentUsage } from "@/lib/agents/connection"
import { whileFocused } from "@/lib/on-screen"
import type { UsageLimit } from "@/models/agents/usage"
import type { AgentId } from "@/models/chat"

const FRESH_FOR_MS = 60_000
const REFRESH_EVERY_MS = 5 * 60_000

/** Cache key of a provider's plan limits. */
export function agentUsageKey(id?: AgentId): readonly string[] {
  return id ? ["agent-usage", id] : ["agent-usage"]
}

/** How to read a provider's plan limits, for hooks that share its cache. */
export function agentUsageOptions(id: AgentId) {
  return queryOptions<UsageLimit[] | null>({
    queryKey: agentUsageKey(id),
    queryFn: () => fetchAgentUsage(id),
    enabled: isTauri(),
    staleTime: FRESH_FOR_MS,
    refetchInterval: whileFocused(REFRESH_EVERY_MS),
  })
}

/**
 * Reads how much of its plan limits a provider's account has used, and keeps
 * it current while a window of rcode's has the focus. `null` means its CLI can't say.
 */
export function useAgentUsage(
  id: AgentId | undefined
): UseQueryResult<UsageLimit[] | null> {
  return useQuery({
    queryKey: agentUsageKey(id),
    queryFn: () => (id ? fetchAgentUsage(id) : null),
    enabled: id !== undefined && isTauri(),
    staleTime: FRESH_FOR_MS,
    refetchInterval: whileFocused(REFRESH_EVERY_MS),
  })
}
