import { Button } from "@repo/ui/components/button"
import { cn } from "@repo/ui/lib/utils"
import { Columns2, Rows2, X } from "lucide-react"

import { ServerChip } from "@/components/terminal/server-chip"
import { TerminalGlyph } from "@/components/terminal/terminal-glyph"
import { isNamedAfterCommand, terminalName } from "@/lib/terminal/describe"
import type { Group } from "@/lib/terminal/groups"
import { requestClose, showTerminal } from "@/lib/terminal/store"
import type { ListedTerminal } from "@/models/terminal"

interface Props {
  group: Group
  /** What is known of the terminals in it. */
  listed: ReadonlyMap<string, ListedTerminal>
  isCurrent: boolean
}

/** A tab of the drawer, named after what runs in the pane used last. */
export function TerminalTab({ group, listed, isCurrent }: Props) {
  const { panes, activeId, direction } = group
  const active = panes.find(({ id }) => id === activeId) ?? panes[0]
  if (!active) return null
  const terminal = listed.get(active.id)
  const running = terminal?.command ? terminal : undefined
  const label = running ? terminalName(running) : `Terminal ${active.number}`
  const servers = panes.flatMap(({ id }) => listed.get(id)?.servers ?? [])
  const [server] = servers
  const Split = direction === "row" ? Columns2 : Rows2

  return (
    <li
      className={cn(
        "group/tab flex h-7 max-w-72 shrink-0 items-center rounded-md transition-colors motion-reduce:transition-none",
        isCurrent
          ? "bg-muted text-foreground"
          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
      )}
    >
      <button
        aria-current={isCurrent || undefined}
        className="flex h-full min-w-0 items-center gap-2 rounded-md pl-2 text-sm outline-hidden focus-visible:ring-2 focus-visible:ring-ring/50"
        onAuxClick={(event) => {
          if (event.button === 1) void requestClose(active.id)
        }}
        onClick={() => showTerminal(active.id)}
        title={terminal?.folder ?? active.folder}
        type="button"
      >
        <TerminalGlyph className="size-3.5" terminal={running} />
        <span
          className={cn(
            "truncate",
            running && isNamedAfterCommand(running) && "font-mono text-xs"
          )}
        >
          {label}
        </span>
        {panes.length > 1 && (
          <span className="flex shrink-0 items-center gap-1 font-mono text-xs text-muted-foreground tabular-nums">
            <Split aria-hidden="true" className="size-3" />
            {panes.length}
            <span className="sr-only"> split terminals</span>
          </span>
        )}
      </button>
      {server && <ServerChip className="ml-2" detail="port" server={server} />}
      {servers.length > 1 && (
        <span className="ml-1 font-mono text-xs text-muted-foreground tabular-nums">
          +{servers.length - 1}
        </span>
      )}
      <Button
        aria-label={`Close ${label}`}
        className={cn(
          "mx-0.5 text-muted-foreground opacity-0 group-hover/tab:opacity-100 hover:text-foreground focus-visible:opacity-100",
          isCurrent && "opacity-100"
        )}
        onClick={() => void requestClose(active.id)}
        size="icon-xs"
        variant="ghost"
      >
        <X />
      </Button>
    </li>
  )
}
