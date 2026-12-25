import { cn } from "@repo/ui/lib/utils"
import { Link } from "@tanstack/react-router"
import { Square, Trash2 } from "lucide-react"

import { ServerChip } from "@/components/terminal/server-chip"
import { TakeoverIcon } from "@/components/terminal/takeover-icon"
import { TerminalMark } from "@/components/terminal/terminal-glyph"
import { TerminalMore } from "@/components/terminal/terminal-more"
import { TopbarAction } from "@/components/topbar-action"
import { WorkingRing } from "@/components/working-ring"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useScopeName } from "@/hooks/terminal/use-scope-name"
import { useTerminalActions } from "@/hooks/terminal/use-terminal-actions"
import { terminalTab } from "@/lib/chat/tabs"
import { relativePath } from "@/lib/chat/workspaces"
import {
  commandAgentName,
  isNamedAfterCommand,
  takeoverLabels,
  terminalName,
} from "@/lib/terminal/describe"
import { formatRelativeTime } from "@/lib/utils"
import type { ListedTerminal } from "@/models/terminal"

/**
 * A terminal in the list: what runs, where, what it serves, and what can be
 * done with it. The whole row opens it in a tab.
 */
export function TerminalRow({ terminal }: { terminal: ListedTerminal }) {
  const { id, kind, command, commandLine, folder, servers, scope } = terminal
  const { conversation, openAs, running, startedAt } = terminal
  const scopeName = useScopeName(scope)
  const { linkClick, keep } = useTabActions()
  const { takeOver, stop, kill } = useTerminalActions()
  const isIdle = command === null
  const name = terminalName(terminal)
  const agent = conversation?.title ? commandAgentName(command) : undefined
  const place = folder && relativePath(folder, undefined)
  const [server] = servers
  const details = [
    isIdle ? "At the prompt" : agent,
    scopeName,
    // An idle one is named after its folder already.
    place,
  ].filter(Boolean)

  return (
    <li className="group/row relative flex min-h-15 items-center gap-3 py-2 pr-2 pl-3 transition-colors duration-100 has-[>a:hover]:bg-muted/50 motion-reduce:transition-none">
      <Link
        aria-label={name}
        className="absolute inset-0 -outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring/60"
        draggable={false}
        onClick={linkClick(terminalTab(id))}
        onDoubleClick={() => keep(terminalTab(id))}
        params={{ terminalId: id }}
        title={commandLine?.slice(0, 300)}
        to="/terminals/$terminalId"
      />
      <span
        className={cn(
          "pointer-events-none flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted/70",
          isIdle && "opacity-60"
        )}
      >
        <TerminalMark className="size-4.5" terminal={terminal} />
      </span>
      <span className="pointer-events-none flex min-w-0 flex-1 flex-col gap-0.5">
        <span
          className={cn(
            "truncate text-sm",
            isIdle ? "text-muted-foreground" : "font-medium",
            isNamedAfterCommand(terminal) && "font-mono text-[13px]"
          )}
        >
          {name}
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          {conversation?.isWorking && (
            <span className="flex shrink-0 items-center gap-1.5 text-foreground/80">
              <WorkingRing className="size-3" />
              Working
            </span>
          )}
          <span className="truncate">{details.join(" · ")}</span>
        </span>
      </span>
      {server && (
        <span className="relative hidden items-center gap-1.5 @min-[600px]:flex">
          <ServerChip detail="name" server={server} />
          {servers.length > 1 && (
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              +{servers.length - 1}
            </span>
          )}
        </span>
      )}
      <span className="pointer-events-none w-9 shrink-0 text-right font-mono text-xs text-muted-foreground tabular-nums">
        {formatRelativeTime(new Date(startedAt))}
      </span>
      <span className="relative flex min-w-32 shrink-0 items-center justify-end opacity-70 transition-opacity duration-100 group-focus-within/row:opacity-100 group-hover/row:opacity-100 motion-reduce:transition-none">
        {openAs && (
          <TopbarAction
            label={takeoverLabels[openAs]}
            onClick={() => void takeOver(terminal)}
          >
            <TakeoverIcon kind={openAs} />
          </TopbarAction>
        )}
        {running !== null && (
          <TopbarAction label="Stop" onClick={() => stop(terminal)}>
            <Square className="size-3 fill-current" />
          </TopbarAction>
        )}
        {kind !== "agent" && (
          <TopbarAction
            className="hover:text-destructive"
            label="Kill terminal"
            onClick={() => kill(terminal)}
          >
            <Trash2 />
          </TopbarAction>
        )}
        <TerminalMore terminal={terminal} />
      </span>
    </li>
  )
}
