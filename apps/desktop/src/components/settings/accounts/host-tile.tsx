import { HostIcon } from "@/components/host-icon"
import { Tile } from "@/components/settings/connection/tile"
import { useAccountTask } from "@/hooks/accounts/use-account-tasks"
import { describeHost, relevantTask } from "@/lib/accounts/describe-host"
import type { CodeHost } from "@/lib/accounts/hosts"
import { unreadableSummary } from "@/lib/connection-summary"
import type { HostStatus } from "@/models/accounts/connection"

interface Props {
  host: CodeHost
  status: HostStatus | undefined
  hasError: boolean
}

/** A code host's tile. */
export function HostTile({ host, status, hasError }: Props) {
  const task = useAccountTask(host.id)

  return (
    <Tile
      value={host.id}
      name={host.name}
      mark={<HostIcon host={host.id} className="size-full" />}
      summary={
        status
          ? describeHost(status, relevantTask(status, task))
          : hasError
            ? unreadableSummary
            : null
      }
      isConnected={Boolean(status?.accounts.length)}
    />
  )
}
