import { TrackerIcon } from "@/components/issues/tracker-icon"
import { Tile } from "@/components/settings/connection/tile"
import { useIssueAccounts } from "@/hooks/issues/use-issue-accounts"
import { unreadableSummary } from "@/lib/connection-summary"
import type { KeyedTracker } from "@/lib/issues/connect"
import { trackerName } from "@/lib/issues/trackers"

interface Props {
  tracker: KeyedTracker
}

/** The tile of a tracker that is connected with a key. */
export function TrackerTile({ tracker: { id } }: Props) {
  const { accounts, isSettled, hasFailed } = useIssueAccounts()
  const isConnected = accounts.some(({ tracker }) => tracker === id)
  return (
    <Tile
      isConnected={isConnected}
      mark={<TrackerIcon className="size-full" tracker={id} />}
      name={trackerName(id)}
      summary={
        hasFailed
          ? unreadableSummary
          : !isSettled
            ? null
            : isConnected
              ? { tone: "ready", label: "Connected" }
              : { tone: "off", label: "Not connected" }
      }
      value={id}
    />
  )
}
