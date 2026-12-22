import { AgentIcon } from "@/components/agent-icon"
import { Tile } from "@/components/settings/connection/tile"
import { useAgentTask } from "@/hooks/agents/use-agent-tasks"
import { describeStatus } from "@/lib/agents/describe-status"
import type { AgentProvider } from "@/lib/agents/providers"
import { unreadableSummary } from "@/lib/connection-summary"
import type { AgentStatus } from "@/models/agents/connection"

interface Props {
  provider: AgentProvider
  status: AgentStatus | undefined
  hasError: boolean
}

/** A provider's tile. */
export function ProviderTile({ provider, status, hasError }: Props) {
  const task = useAgentTask(provider.id)

  return (
    <Tile
      value={provider.id}
      name={provider.name}
      mark={<AgentIcon agent={provider.id} className="size-full" />}
      summary={
        status
          ? describeStatus(status, task)
          : hasError
            ? unreadableSummary
            : null
      }
      isConnected={Boolean(status?.installed && status.auth === "signedIn")}
    />
  )
}
