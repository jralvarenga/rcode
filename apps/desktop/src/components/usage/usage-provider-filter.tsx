import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { ChevronDown, ListFilter } from "lucide-react"

import { AgentIcon } from "@/components/agent-icon"
import { agentProviders } from "@/lib/agents/providers"
import type { AgentId } from "@/models/chat"
import { transcriptProviders } from "@/models/usage/report"

interface Props {
  limits: boolean
  hidden: AgentId[]
  onChange: (hidden: AgentId[]) => void
}

/** Shows provider visibility controls for the current metric. */
export function UsageProviderFilter({ limits, hidden, onChange }: Props) {
  const providers = agentProviders.filter(
    ({ id }) =>
      limits || transcriptProviders.some((provider) => provider === id)
  )
  const visible = providers.filter(({ id }) => !hidden.includes(id)).length

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button size="sm" variant="outline" />}>
        <ListFilter />
        {visible === providers.length
          ? "All providers"
          : `${visible} ${visible === 1 ? "provider" : "providers"}`}
        <ChevronDown className="text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Providers</DropdownMenuLabel>
          {providers.map(({ id, cli }) => (
            <DropdownMenuCheckboxItem
              checked={!hidden.includes(id)}
              closeOnSelect={false}
              key={id}
              onCheckedChange={(checked) => {
                onChange(
                  checked
                    ? hidden.filter((item) => item !== id)
                    : [...hidden, id]
                )
              }}
            >
              <AgentIcon agent={id} className="size-4" />
              {cli}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuGroup>
        {!limits && (
          <p className="px-2.5 py-2 text-xs text-muted-foreground">
            Transcript usage covers Codex, Claude Code, and Grok Build.
          </p>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
