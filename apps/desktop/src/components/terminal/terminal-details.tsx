import { Button } from "@repo/ui/components/button"
import { cn } from "@repo/ui/lib/utils"
import { AppWindow, Square, SquareTerminal, Trash2 } from "lucide-react"
import type { ReactNode } from "react"

import { AppMark } from "@/components/terminal/app-mark"
import { CommandBlock } from "@/components/terminal/command-block"
import { ProcessTree } from "@/components/terminal/process-tree"
import { ServerCard } from "@/components/terminal/server-card"
import { TakeoverIcon } from "@/components/terminal/takeover-icon"
import { TerminalMark } from "@/components/terminal/terminal-glyph"
import { WorkingRing } from "@/components/working-ring"
import { useTerminalActions } from "@/hooks/terminal/use-terminal-actions"
import { relativePath } from "@/lib/chat/workspaces"
import {
  appName,
  commandAgentName,
  isNamedAfterCommand,
  takeoverHint,
  takeoverLabels,
  terminalName,
} from "@/lib/terminal/describe"
import { formatRelativeTime } from "@/lib/utils"
import type { ListedTerminal } from "@/models/terminal"

/**
 * A terminal rcode didn't open: what runs in it, what it serves, and the ways
 * to bring it here, show it in its app or end it.
 */
export function TerminalDetails({ terminal }: { terminal: ListedTerminal }) {
  const { kind, appPath, folder, command, commandLine, servers } = terminal
  const { processes, startedAt, openAs, running, hostsApp, tty } = terminal
  const { conversation } = terminal
  const { open, takeOver, stop, kill, showApp } = useTerminalActions()
  const app = appName(terminal)
  const agent = conversation?.title ? commandAgentName(command) : undefined
  const time = formatRelativeTime(new Date(startedAt))
  const facts = [
    agent,
    kind === "agent" ? `Started by ${app}` : app,
    command === null ? "At the prompt" : undefined,
    time === "now" ? "Just started" : time,
    tty,
  ].filter(Boolean)

  return (
    <div className="min-h-0 flex-1 scroll-fade overflow-y-auto">
      <div className="mx-auto flex w-full max-w-3xl animate-appear flex-col gap-9 px-6 pt-12 pb-14 motion-reduce:animate-none">
        <header className="flex flex-col gap-6">
          <div className="flex items-center gap-4">
            <span className="relative flex size-14 shrink-0 items-center justify-center rounded-2xl border bg-muted/50">
              <TerminalMark className="size-7" terminal={terminal} />
              {appPath && (
                <AppMark
                  appPath={appPath}
                  className="absolute -right-2 -bottom-2 size-6.5"
                  kind={kind}
                />
              )}
            </span>
            <div className="flex min-w-0 flex-col gap-1.5">
              <h1
                className={cn(
                  "line-clamp-2 text-2xl leading-tight font-medium break-words select-text",
                  isNamedAfterCommand(terminal) &&
                    "font-mono text-xl tracking-tight"
                )}
              >
                {terminalName(terminal)}
              </h1>
              <p className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
                {conversation?.isWorking && (
                  <span className="flex shrink-0 items-center gap-1.5 text-foreground/80">
                    <WorkingRing className="size-3.5" />
                    Working
                  </span>
                )}
                <span className="truncate">{facts.join(" · ")}</span>
              </p>
            </div>
          </div>
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {openAs && (
                <Button onClick={() => void takeOver(terminal)} size="sm">
                  <TakeoverIcon kind={openAs} />
                  {takeoverLabels[openAs]}
                </Button>
              )}
              {appPath && (
                <Button
                  onClick={() => showApp(terminal)}
                  size="sm"
                  variant="outline"
                >
                  <AppWindow />
                  Show {app}
                </Button>
              )}
              {folder && (
                <Button
                  onClick={() => open(folder)}
                  size="sm"
                  variant="outline"
                >
                  <SquareTerminal />
                  New terminal here
                </Button>
              )}
              <span className="flex-1" />
              {running !== null && (
                <Button
                  onClick={() => stop(terminal)}
                  size="sm"
                  variant="outline"
                >
                  <Square className="size-3 fill-current" />
                  Stop
                </Button>
              )}
              {kind !== "agent" && (
                <Button
                  onClick={() => kill(terminal)}
                  size="sm"
                  variant="destructive"
                >
                  <Trash2 />
                  Kill terminal
                </Button>
              )}
            </div>
            {(openAs || hostsApp) && (
              <p className="text-sm text-muted-foreground">
                {openAs
                  ? takeoverHint(openAs, app)
                  : "rcode itself was started from this terminal, so it quits if this ends."}
              </p>
            )}
          </div>
        </header>

        {servers.length > 0 && (
          <Section title={servers.length === 1 ? "Server" : "Servers"}>
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-3">
              {servers.map((server) => (
                <ServerCard
                  key={server.port}
                  server={server}
                  terminal={terminal}
                />
              ))}
            </ul>
          </Section>
        )}
        {commandLine && (
          <Section
            detail={folder && relativePath(folder, undefined)}
            title="Command"
          >
            <CommandBlock command={commandLine} />
          </Section>
        )}
        {processes.length > 1 && (
          <Section title="Processes">
            <ProcessTree processes={processes} servers={servers} />
          </Section>
        )}
      </div>
    </div>
  )
}

function Section({
  title,
  detail,
  children,
}: {
  title: string
  detail?: string | null
  children: ReactNode
}) {
  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex items-baseline gap-3 px-1">
        <h2 className="text-sm font-medium">{title}</h2>
        {detail && (
          <span className="min-w-0 truncate font-mono text-xs text-muted-foreground select-text">
            {detail}
          </span>
        )}
      </div>
      {children}
    </section>
  )
}
