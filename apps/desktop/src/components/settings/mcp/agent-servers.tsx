import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@repo/ui/components/input-group"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select"
import { Skeleton } from "@repo/ui/components/skeleton"
import { Spinner } from "@repo/ui/components/spinner"
import { Search } from "lucide-react"
import { useState } from "react"

import { AgentIcon } from "@/components/agent-icon"
import { LoadFailed } from "@/components/load-failed"
import { AgentServerRow } from "@/components/settings/mcp/agent-server-row"
import { useAgentMcpServers } from "@/hooks/mcp/use-agent-mcp-servers"
import { agentProviders } from "@/lib/agents/providers"
import { type AgentMcpServer, filterServers, findOwn } from "@/lib/mcp/found"
import type { McpServers } from "@/models/mcp"

interface Props {
  saved: McpServers
  onAdd: (server: AgentMcpServer) => void
}

const ALL = "all"

/** The servers the agents have on their own, from their files and their CLIs. */
export function AgentServers({ saved, onAdd }: Props) {
  const { servers, isLoading, asking, isError, refetch } = useAgentMcpServers()
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState(ALL)
  const provider = agentProviders.find(({ id }) => id === filter)
  const shown = filterServers(servers, query, provider?.id)

  return (
    <section className="flex flex-col gap-3">
      <header className="flex flex-col gap-1">
        <h3 className="flex items-baseline gap-2 text-base font-medium">
          Already in your agents
          {servers.length > 0 && (
            <span className="font-mono text-xs font-normal text-muted-foreground tabular-nums">
              {servers.length}
            </span>
          )}
        </h3>
        <p className="text-muted-foreground">
          Each agent keeps using these by itself. Add one to rcode to give it to
          the others too.
        </p>
      </header>
      {servers.length > 0 && (
        <div className="flex gap-2">
          <InputGroup className="flex-1">
            <InputGroupAddon>
              <Search aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              aria-label="Search your agents’ servers"
              autoComplete="off"
              onChange={({ target }) => setQuery(target.value)}
              placeholder="Search servers"
              value={query}
            />
          </InputGroup>
          <Select
            onValueChange={(value) => setFilter(String(value))}
            value={filter}
          >
            <SelectTrigger aria-label="Agent" className="w-44">
              <SelectValue>{provider?.name ?? "All agents"}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All agents</SelectItem>
              {agentProviders.map(({ id, name }) => (
                <SelectItem key={id} value={id}>
                  <AgentIcon agent={id} />
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {asking.length > 0 && (
        <p
          className="flex items-center gap-2 text-muted-foreground"
          role="status"
        >
          <Spinner />
          Asking {asking.join(", ")}
        </p>
      )}
      {isError && (
        <LoadFailed
          refetch={refetch}
          title="Couldn’t read your agents’ MCP servers"
        >
          The servers in your agents’ config files aren’t available right now.
        </LoadFailed>
      )}
      {shown.length > 0 ? (
        <ul className="divide-y">
          {shown.map((server) => (
            <AgentServerRow
              isOff={saved.agentServersOff.includes(server.name)}
              key={server.key}
              onAdd={() => onAdd(server)}
              own={findOwn(server, saved.servers)}
              server={server}
            />
          ))}
        </ul>
      ) : isLoading ? (
        <Skeleton className="h-16 rounded-xl" />
      ) : (
        !asking.length &&
        !isError && (
          <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
            {servers.length
              ? "No server matches."
              : "None of your agents has a server of its own."}
          </p>
        )
      )}
    </section>
  )
}
