import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { cn } from "@repo/ui/lib/utils"
import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { ChevronDown, FilePen, Hand, ShieldOff } from "lucide-react"

import { agentStatusOptions } from "@/hooks/agents/use-agent-status"
import type { Access, AgentId } from "@/models/chat"

/** Each access level: its icon, its name and what it allows. */
export const accessLevels = {
  ask: {
    icon: Hand,
    label: "Ask first",
    note: "Asks before editing files or running risky commands.",
  },
  edits: {
    icon: FilePen,
    label: "Allow edits",
    note: "Edits files in the folder. Still asks for the rest.",
  },
  full: {
    icon: ShieldOff,
    label: "Full access",
    note: "Only asks before putting a database, a project, your data or this Mac at risk.",
  },
} satisfies Record<Access, unknown>
export const accessOrder = ["ask", "edits", "full"] as const

interface Props {
  value: Access
  agent: AgentId | undefined
  className?: string
  onChange: (access: Access) => void
}

/** Chooses what the agent may do without asking (FR-AG-4). */
export function AccessPicker({ value, agent, className, onChange }: Props) {
  const status = useQuery({
    ...agentStatusOptions("grok"),
    enabled: agent === "grok" && isTauri(),
    staleTime: Number.POSITIVE_INFINITY,
  })
  // It has no setting for edits, so promising to ask would be wrong.
  const editsAnyway =
    agent === "grok" && status.data?.editsWithoutAsking === true
  const { icon: Icon, label } = accessLevels[value]

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Access: ${label}`}
        render={
          <Button
            className={cn(
              className,
              value === "full" && "text-warning hover:text-warning"
            )}
            size="sm"
            variant="ghost"
          />
        }
      >
        <Icon aria-hidden="true" className="size-3" />
        {label}
        <ChevronDown className="size-2.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72" side="top">
        <DropdownMenuRadioGroup
          onValueChange={(next) => onChange(next as Access)}
          value={value}
        >
          {accessOrder.map((id) => (
            <DropdownMenuRadioItem
              className="items-start py-1.5"
              closeOnSelect
              key={id}
              value={id}
            >
              <span className="flex flex-col gap-0.5">
                {accessLevels[id].label}
                <span className="text-xs leading-4 text-muted-foreground">
                  {id === "ask" && editsAnyway
                    ? "Asks before commands. This version of Grok Build edits files without asking."
                    : accessLevels[id].note}
                </span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
