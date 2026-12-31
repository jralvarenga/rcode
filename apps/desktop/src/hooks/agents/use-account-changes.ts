import { type QueryClient, useQueryClient } from "@tanstack/react-query"
import { useEffect } from "react"

import { agentModelsKey } from "@/hooks/agents/use-agent-models"
import { agentStatusKey } from "@/hooks/agents/use-agent-status"
import { agentUsageKey } from "@/hooks/agents/use-agent-usage"
import type { AgentStatus } from "@/models/agents/connection"

/**
 * Reads a provider's models and limits again when its status shows another
 * account. A sign-in finished in a terminal only shows there. Mount it once at
 * the app root.
 */
export function useAccountChanges(): void {
  const client = useQueryClient()
  useEffect(() => watchAccounts(client), [client])
}

/** Does the watching. Returns how to stop. */
export function watchAccounts(client: QueryClient): () => void {
  const accounts = new Map<string, string>()
  const [scope] = agentStatusKey()
  return client.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" || event.action.type !== "success") return
    if (event.query.queryKey[0] !== scope) return
    const { id, auth, account }: AgentStatus = event.query.state.data
    const current = JSON.stringify([auth, account?.email, account?.plan])
    const last = accounts.get(id)
    accounts.set(id, current)
    if (last === undefined || last === current) return
    void client.invalidateQueries({ queryKey: agentModelsKey(id) })
    void client.invalidateQueries({ queryKey: agentUsageKey(id) })
  })
}
