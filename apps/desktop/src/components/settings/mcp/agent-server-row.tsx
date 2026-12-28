import { Button } from "@repo/ui/components/button"
import { Switch } from "@repo/ui/components/switch"
import { cn } from "@repo/ui/lib/utils"
import { Check, Plus } from "lucide-react"

import { AgentIcon } from "@/components/agent-icon"
import { ServerIcon } from "@/components/settings/mcp/server-icon"
import { useLeaveOutServer } from "@/hooks/mcp/use-mcp-servers"
import { agentProviders } from "@/lib/agents/providers"
import { describeServer } from "@/lib/mcp/describe"
import type { AgentMcpServer } from "@/lib/mcp/found"
import type { AgentId } from "@/models/chat"
import type { OwnServer } from "@/models/mcp"

interface Props {
  server: AgentMcpServer
  /** The server of rcode's that it is, once it was added. */
  own: OwnServer | undefined
  /** Whether rcode's chats leave it out. */
  isOff: boolean
  onAdd: () => void
}

const statusTexts = {
  connected: "Connected",
  needsSignIn: "Needs sign-in in its agent",
  failed: "Couldn’t connect",
  disabled: "Off in its agent",
  unknown: undefined,
} as const

function nameOf(id: AgentId): string {
  return agentProviders.find((provider) => provider.id === id)?.name ?? id
}

/** A server an agent has on its own: who has it, how it is, and Add. */
export function AgentServerRow({ server, own, isOff, onAdd }: Props) {
  const { name, providers, sources, leavers, status, host } = server
  const leaveOut = useLeaveOutServer(name)
  const place = server.server ? describeServer(server.server) : host
  const owners = providers.map(nameOf).join(", ")
  const leaverNames = leavers.map(nameOf).join(" and ")
  const isLeftOut = isOff && leavers.length > 0
  // rcode's own takes the place of one with the same name.
  const isReplaced = own?.name === name && own.isEnabled
  const isDisabled =
    sources.length > 0 && sources.every((source) => source.isDisabled)
  // Codex can't join a command with an address, so rcode's isn't given to it.
  const isKept =
    isReplaced &&
    providers.includes("openai") &&
    own.server.type !== server.server?.type
  const state = isKept
    ? `${nameOf("openai")} keeps its own`
    : isLeftOut
      ? `Off in rcode for ${leaverNames}`
      : isDisabled
        ? statusTexts.disabled
        : statusTexts[status ?? "unknown"]
  const from = sources
    .map(({ file, project }) => (project ? `${file} (${project})` : file))
    .join("\n")
  const isOld = sources.length > 0 && !server.server

  return (
    <li className="flex min-h-16 items-center gap-3 py-3">
      <ServerIcon host={host} name={name} server={server.server} />
      <div className={cn("min-w-0 flex-1", isLeftOut && "opacity-70")}>
        <p className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium" title={from || undefined}>
            {name}
          </span>
          <span className="flex shrink-0 gap-1" title={owners}>
            {providers.map((id) => (
              <AgentIcon agent={id} className="size-3.5" key={id} />
            ))}
            <span className="sr-only">In {owners}</span>
          </span>
        </p>
        <p className="flex min-w-0 gap-1.5 text-muted-foreground">
          {state && <span className="shrink-0">{state}</span>}
          {state && place && <span aria-hidden="true">·</span>}
          {place && (
            <span
              className="truncate font-mono text-xs leading-5"
              title={place}
            >
              {place}
            </span>
          )}
          {!state && !place && <span>In {owners}</span>}
        </p>
      </div>
      {own ? (
        <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
          <Check aria-hidden="true" className="size-4" />
          Added
        </span>
      ) : server.server ? (
        <Button onClick={onAdd} size="sm" variant="outline">
          <Plus />
          Add
        </Button>
      ) : (
        isOld && (
          <span
            className="shrink-0 text-muted-foreground"
            title="It uses SSE or WebSocket, which rcode can’t carry to the others."
          >
            Can’t be added
          </span>
        )
      )}
      {leavers.length > 0 && !isReplaced && (
        <Switch
          aria-label={`Use ${name} in rcode with ${leaverNames}`}
          checked={!isOff}
          disabled={leaveOut.isPending}
          onCheckedChange={(checked) => leaveOut.mutate(!checked)}
        />
      )}
    </li>
  )
}
