import { HostPanel } from "@/components/settings/accounts/host-panel"
import { HostTile } from "@/components/settings/accounts/host-tile"
import { OnePasswordPanel } from "@/components/settings/accounts/one-password-panel"
import { OnePasswordTile } from "@/components/settings/accounts/one-password-tile"
import { T3Panel } from "@/components/settings/accounts/t3-panel"
import { T3Tile } from "@/components/settings/accounts/t3-tile"
import { TrackerPanel } from "@/components/settings/accounts/tracker-panel"
import { TrackerTile } from "@/components/settings/accounts/tracker-tile"
import { ConnectionPage } from "@/components/settings/connection/connection-page"
import {
  useHostStatuses,
  useRefreshHosts,
} from "@/hooks/accounts/use-host-status"
import { accountHosts, codeHosts } from "@/lib/accounts/hosts"
import { keyedTrackers } from "@/lib/issues/connect"

/**
 * Every code host, 1Password, the issue trackers and T3 Code as tiles, and the
 * selected one's accounts below.
 */
export function AccountsPage() {
  const statuses = useHostStatuses()
  const { isRefreshing, refresh } = useRefreshHosts()

  return (
    <ConnectionPage
      label="Accounts"
      noun="accounts"
      columns={5}
      items={accountHosts}
      statuses={statuses}
      isRefreshing={isRefreshing}
      onRefresh={() => void refresh()}
      renderTile={({ id }, status, hasError) => {
        const host = codeHosts.find((host) => host.id === id)
        return host ? (
          <HostTile host={host} status={status} hasError={hasError} />
        ) : (
          <OnePasswordTile status={status} hasError={hasError} />
        )
      }}
      renderPanel={({ id }, status) => {
        const host = codeHosts.find((host) => host.id === id)
        return host ? (
          <HostPanel host={host} status={status} />
        ) : (
          <OnePasswordPanel
            status={status}
            isRefreshing={isRefreshing}
            onRefresh={() => void refresh()}
          />
        )
      }}
      describeCli={({ cli }, status) =>
        [cli, status?.version].filter(Boolean).join(" ")
      }
      extraTile={
        <>
          {keyedTrackers.map((tracker) => (
            <TrackerTile key={tracker.id} tracker={tracker} />
          ))}
          <T3Tile />
        </>
      }
      extraPanel={
        <>
          {keyedTrackers.map((tracker) => (
            <TrackerPanel key={tracker.id} tracker={tracker} />
          ))}
          <T3Panel />
        </>
      }
    />
  )
}
