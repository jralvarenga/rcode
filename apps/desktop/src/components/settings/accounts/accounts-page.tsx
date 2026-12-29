import { HostPanel } from "@/components/settings/accounts/host-panel"
import { HostTile } from "@/components/settings/accounts/host-tile"
import { T3Panel } from "@/components/settings/accounts/t3-panel"
import { T3Tile } from "@/components/settings/accounts/t3-tile"
import { ConnectionPage } from "@/components/settings/connection/connection-page"
import {
  useHostStatuses,
  useRefreshHosts,
} from "@/hooks/accounts/use-host-status"
import { codeHosts } from "@/lib/accounts/hosts"

/** Every code host and T3 Code as tiles, and the selected one's accounts below. */
export function AccountsPage() {
  const statuses = useHostStatuses()
  const { isRefreshing, refresh } = useRefreshHosts()

  return (
    <ConnectionPage
      label="Accounts"
      noun="accounts"
      columns={5}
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
      extraTile={<T3Tile />}
      extraPanel={<T3Panel />}
    />
  )
}
