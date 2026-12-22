import { Tabs, TabsContent } from "@repo/ui/components/tabs"
import { isTauri } from "@tauri-apps/api/core"
import { useState } from "react"

import { HostPanel } from "@/components/settings/accounts/host-panel"
import { HostTile } from "@/components/settings/accounts/host-tile"
import { PanelError } from "@/components/settings/connection/panel-error"
import { PanelFooter } from "@/components/settings/connection/panel-footer"
import { PanelSkeleton } from "@/components/settings/connection/panel-skeleton"
import { TileList } from "@/components/settings/connection/tile-list"
import {
  useHostStatuses,
  useRefreshHosts,
} from "@/hooks/accounts/use-host-status"
import { codeHosts } from "@/lib/accounts/hosts"
import type { HostId } from "@/models/accounts/connection"

/** Every code host as a tile, and the selected one's accounts below. */
export function AccountsPage() {
  const statuses = useHostStatuses()
  const { isRefreshing, refresh } = useRefreshHosts()
  const [selected, setSelected] = useState<HostId>("github")

  if (!isTauri()) {
    return (
      <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
        Open the rcode desktop app to connect accounts. A browser can’t run
        their CLIs.
      </p>
    )
  }

  return (
    <Tabs
      value={selected}
      onValueChange={(value) => {
        const host = codeHosts.find(({ id }) => id === value)
        if (host) setSelected(host.id)
      }}
      className="gap-8"
    >
      <TileList label="Code hosts" columns={4}>
        {codeHosts.map((host, index) => (
          <HostTile
            key={host.id}
            host={host}
            status={statuses[index]?.data}
            hasError={Boolean(statuses[index]?.error)}
          />
        ))}
      </TileList>
      {codeHosts.map((host, index) => {
        const { data, error, refetch } = statuses[index] ?? {}
        return (
          <TabsContent key={host.id} value={host.id}>
            {data ? (
              <HostPanel host={host} status={data} />
            ) : error ? (
              <PanelError
                name={host.name}
                cli={host.cli}
                message={error.message}
                onRetry={() => void refetch?.()}
              />
            ) : (
              <PanelSkeleton name={host.name} />
            )}
            <PanelFooter
              cli={host.cli}
              detail={[host.cli, data?.version].filter(Boolean).join(" ")}
              docsUrl={host.docsUrl}
              isRefreshing={isRefreshing}
              onRefresh={() => void refresh()}
            />
          </TabsContent>
        )
      })}
    </Tabs>
  )
}
