import { Tabs, TabsContent } from "@repo/ui/components/tabs"
import { isTauri } from "@tauri-apps/api/core"
import { useState } from "react"

import { PanelError } from "@/components/settings/connection/panel-error"
import { PanelFooter } from "@/components/settings/connection/panel-footer"
import { PanelSkeleton } from "@/components/settings/connection/panel-skeleton"
import { TileList } from "@/components/settings/connection/tile-list"
import { ProviderPanel } from "@/components/settings/providers/provider-panel"
import { ProviderTile } from "@/components/settings/providers/provider-tile"
import {
  useAgentStatuses,
  useRefreshAgents,
} from "@/hooks/agents/use-agent-status"
import { agentProviders } from "@/lib/agents/providers"
import type { AgentId } from "@/models/chat"

/** Every provider as a tile, the selected one below (FR-AG-1, FR-AG-3). */
export function ProvidersPage() {
  const statuses = useAgentStatuses()
  const { isRefreshing, refresh } = useRefreshAgents()
  const [selected, setSelected] = useState<AgentId>("openai")

  if (!isTauri()) {
    return (
      <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
        Open the rcode desktop app to connect providers. A browser can’t run
        their CLIs.
      </p>
    )
  }

  return (
    <Tabs
      value={selected}
      onValueChange={(value) => {
        const provider = agentProviders.find(({ id }) => id === value)
        if (provider) setSelected(provider.id)
      }}
      className="gap-8"
    >
      <TileList label="Providers" columns={5}>
        {agentProviders.map((provider, index) => (
          <ProviderTile
            key={provider.id}
            provider={provider}
            status={statuses[index]?.data}
            hasError={Boolean(statuses[index]?.error)}
          />
        ))}
      </TileList>
      {agentProviders.map((provider, index) => {
        const { data, error, refetch } = statuses[index] ?? {}
        return (
          <TabsContent key={provider.id} value={provider.id}>
            {data ? (
              <ProviderPanel provider={provider} status={data} />
            ) : error ? (
              <PanelError
                name={provider.name}
                cli={provider.cli}
                message={error.message}
                onRetry={() => void refetch?.()}
              />
            ) : (
              <PanelSkeleton name={provider.name} />
            )}
            <PanelFooter
              cli={provider.cli}
              detail={data?.path ?? provider.cli}
              docsUrl={provider.docsUrl}
              isRefreshing={isRefreshing}
              onRefresh={() => void refresh()}
            />
          </TabsContent>
        )
      })}
    </Tabs>
  )
}
