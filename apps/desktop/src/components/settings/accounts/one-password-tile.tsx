import { OnePasswordLogo } from "@/components/one-password-logo"
import { Tile } from "@/components/settings/connection/tile"
import { useAccountTask } from "@/hooks/accounts/use-account-tasks"
import { describeHost, relevantTask } from "@/lib/accounts/describe-host"
import { onePassword } from "@/lib/accounts/hosts"
import {
  type ConnectionSummary,
  unreadableSummary,
} from "@/lib/connection-summary"
import { useOnePassword } from "@/lib/secrets/one-password"
import type { AccountTask, HostStatus } from "@/models/accounts/connection"

interface Props {
  status: HostStatus | undefined
  hasError: boolean
}

/** 1Password's tile. */
export function OnePasswordTile({ status, hasError }: Props) {
  const task = useAccountTask(onePassword.id)
  const { length } = useOnePassword((state) => state.accounts)

  return (
    <Tile
      value={onePassword.id}
      name={onePassword.name}
      mark={<OnePasswordLogo className="size-full" />}
      summary={
        status
          ? summarize(status, task, length)
          : hasError
            ? unreadableSummary
            : null
      }
      isConnected={Boolean(status?.accounts.length && length)}
    />
  )
}

function summarize(
  status: HostStatus,
  task: AccountTask | undefined,
  count: number
): ConnectionSummary {
  const summary = describeHost(status, relevantTask(status, task))
  if (summary.tone === "busy" || !status.installed) return summary
  if (status.auth === "signedOut") {
    return { tone: "attention", label: "Not connected" }
  }
  if (!status.accounts.length) return summary
  if (!count) return { tone: "off", label: "Off" }
  return {
    tone: "ready",
    label: count > 1 ? `${count} accounts` : "Connected",
  }
}
