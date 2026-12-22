import { ConnectionPage } from "@/components/settings/connection/connection-page"
import { ProviderPanel } from "@/components/settings/providers/provider-panel"
import { ProviderTile } from "@/components/settings/providers/provider-tile"
import {
  useAgentStatuses,
  useRefreshAgents,
} from "@/hooks/agents/use-agent-status"
import { agentProviders } from "@/lib/agents/providers"

/** Every provider as a tile, the selected one below (FR-AG-1, FR-AG-3). */
export function ProvidersPage() {
  const statuses = useAgentStatuses()
  const { isRefreshing, refresh } = useRefreshAgents()

  return (
    <ConnectionPage
      label="Providers"
      noun="providers"
      columns={5}
      items={agentProviders}
      statuses={statuses}
      isRefreshing={isRefreshing}
      onRefresh={() => void refresh()}
      renderTile={(provider, status, hasError) => (
        <ProviderTile provider={provider} status={status} hasError={hasError} />
      )}
      renderPanel={(provider, status) => (
        <ProviderPanel provider={provider} status={status} />
      )}
      describeCli={({ cli }, status) => status?.path ?? cli}
    />
  )
}
