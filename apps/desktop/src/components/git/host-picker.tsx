import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { Skeleton } from "@repo/ui/components/skeleton"
import { ChevronDown } from "lucide-react"

import { HostIcon } from "@/components/host-icon"
import { codeHosts } from "@/lib/accounts/hosts"
import type { HostId } from "@/models/accounts/connection"

interface Props {
  /** The account each host is signed in to, if any. */
  accounts: ReadonlyMap<HostId, unknown>
  selected: HostId | undefined
  isReading: boolean
  onPick: (host: HostId) => void
  /** Opens the settings where the others are connected. */
  onConnect: () => void
}

/** Picks one of the connected code hosts, or goes to connect another. */
export function HostPicker({
  accounts,
  selected,
  isReading,
  onPick,
  onConnect,
}: Props) {
  if (isReading && !selected) return <Skeleton className="h-8 w-48" />
  const ready = codeHosts.filter(({ id }) => accounts.get(id))
  const rest = codeHosts.filter(({ id }) => !accounts.get(id))
  const current = ready.find(({ id }) => id === selected)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Host: ${current?.name ?? "none"}`}
        render={
          <Button
            className="w-48 justify-between px-2.5 font-normal"
            size="sm"
            type="button"
            variant="outline"
          />
        }
      >
        <span className="flex min-w-0 items-center gap-2">
          {current && <HostIcon host={current.id} />}
          {current?.name ?? "Connect a host"}
        </span>
        <ChevronDown aria-hidden="true" className="text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {ready.length > 0 && (
          <DropdownMenuRadioGroup
            onValueChange={(value) => onPick(value as HostId)}
            value={selected ?? ""}
          >
            {ready.map(({ id, name }) => (
              <DropdownMenuRadioItem closeOnSelect key={id} value={id}>
                <HostIcon host={id} />
                {name}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        )}
        {ready.length > 0 && rest.length > 0 && <DropdownMenuSeparator />}
        {rest.map(({ id, name }) => (
          <DropdownMenuItem key={id} onClick={onConnect}>
            <HostIcon host={id} />
            {name}
            <span className="ml-auto text-muted-foreground">Connect</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
