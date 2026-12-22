import { HostPanel } from "@/components/settings/accounts/host-panel"
import { HostTile } from "@/components/settings/accounts/host-tile"
import { ConnectionPage } from "@/components/settings/connection/connection-page"
import {
  useHostStatuses,
  useRefreshHosts,
} from "@/hooks/accounts/use-host-status"
import { codeHosts } from "@/lib/accounts/hosts"

/** Every code host as a tile, and the selected one's accounts below. */
export function AccountsPage() {
  const statuses = useHostStatuses()
  const { isRefreshing, refresh } = useRefreshHosts()

  return (
    <ConnectionPage
      label="Code hosts"
      noun="accounts"
      columns={4}
      items={codeHosts}
      statuses={statuses}
      isRefreshing={isRefreshing}
      onRefresh={() => void refresh()}
      renderTile={(host, status, hasError) => (
        <HostTile host={host} status={status} hasError={hasError} />
      )}
      renderPanel={(host, status) => <HostPanel host={host} status={status} />}
      describeCli={({ cli }, status) =>
        [cli, status?.version].filter(Boolean).join(" ")
      }
    />
  )
}
