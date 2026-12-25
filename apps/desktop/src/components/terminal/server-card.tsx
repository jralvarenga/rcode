import { ArrowUpRight, Square } from "lucide-react"

import { TopbarAction } from "@/components/topbar-action"
import { useTerminalActions } from "@/hooks/terminal/use-terminal-actions"
import { relativePath } from "@/lib/chat/workspaces"
import { openLink } from "@/lib/external"
import { serverAddress } from "@/lib/terminal/describe"
import type { ListedTerminal, TerminalServer } from "@/models/terminal"

interface Props {
  server: TerminalServer
  terminal: ListedTerminal
}

/**
 * A server that is up, led by its port. A click opens it in the browser when
 * it's a website, and Stop ends the command that serves it, or only the
 * server when an agent started it.
 */
export function ServerCard({ server, terminal }: Props) {
  const { name, port, isWeb } = server
  const { stop } = useTerminalActions()
  const address = serverAddress(server)
  const { folder } = terminal

  return (
    <li className="group/server relative flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4 transition-colors duration-150 has-[>button:hover]:border-foreground/20 motion-reduce:transition-none dark:bg-card/60">
      {isWeb && (
        <button
          aria-label={`Open ${name} at ${address}`}
          className="absolute inset-0 rounded-xl outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50"
          onClick={() => openLink(`http://${address}`)}
          title={`Open ${address}`}
          type="button"
        />
      )}
      <div className="pointer-events-none flex h-5 items-center gap-2 text-sm">
        <span
          aria-hidden="true"
          className="mx-1 size-1.5 shrink-0 rounded-full bg-success ring-3 ring-success/20"
        />
        <span className="truncate font-medium">{name}</span>
        {isWeb && (
          <ArrowUpRight
            aria-hidden="true"
            className="ml-auto size-4 shrink-0 text-muted-foreground transition-colors group-has-[>button:hover]/server:text-foreground motion-reduce:transition-none"
          />
        )}
      </div>
      <div className="pointer-events-none flex items-end gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="font-mono text-2xl leading-none tracking-tight tabular-nums">
            <span className="text-muted-foreground">:</span>
            {port}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {folder ? relativePath(folder, undefined) : address}
          </span>
        </div>
        <TopbarAction
          className="pointer-events-auto relative -mr-2 -mb-2 opacity-60 group-hover/server:opacity-100 focus-visible:opacity-100"
          label={`Stop ${name}`}
          onClick={() => stop(terminal, server)}
        >
          <Square className="size-3 fill-current" />
        </TopbarAction>
      </div>
    </li>
  )
}
