import { ServerIcon } from "@/components/server-icon"
import { useFoundServers } from "@/hooks/mcp/use-agent-mcp-servers"
import { useMcpServers } from "@/hooks/mcp/use-mcp-servers"
import { toolStyles } from "@/lib/chat/activity"
import { findServer, type Integration } from "@/lib/chat/integrations"

interface Props {
  integration: Integration
}

/** The icon of the integration a call uses, or a tool's when it has none. */
export function IntegrationIcon({ integration }: Props) {
  const own = findServer(useMcpServers().data?.servers, integration)
  const found = findServer(useFoundServers().data, integration)

  return (
    <ServerIcon
      className="size-4"
      fallback={toolStyles.other.icon}
      host={integration.host}
      name={integration.name}
      own={own}
      server={own?.server ?? found?.server ?? null}
    />
  )
}
