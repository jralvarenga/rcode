import { Button } from "@repo/ui/components/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@repo/ui/components/empty"
import { Link } from "@tanstack/react-router"
import { PanelBottom, Square, SquareTerminal, Trash2 } from "lucide-react"
import { lazy, Suspense, useEffect } from "react"

import { ServerChip } from "@/components/terminal/server-chip"
import { TerminalDetails } from "@/components/terminal/terminal-details"
import { TerminalMore } from "@/components/terminal/terminal-more"
import { TopbarAction } from "@/components/topbar-action"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useScopeName } from "@/hooks/terminal/use-scope-name"
import { useTerminalActions } from "@/hooks/terminal/use-terminal-actions"
import { useTerminals } from "@/hooks/terminal/use-terminals"
import { relativePath } from "@/lib/chat/workspaces"
import { terminalName } from "@/lib/terminal/describe"
import { requestTerminalFocus } from "@/lib/terminal/focus"
import { findGroup } from "@/lib/terminal/groups"
import { revealTerminal, useTerminalStore } from "@/lib/terminal/store"
import type { ListedTerminal } from "@/models/terminal"

const TerminalView = lazy(() =>
  import("@/components/terminal/terminal-view").then((module) => ({
    default: module.TerminalView,
  }))
)

/**
 * One terminal over the whole page: rcode's own is live, and one outside
 * shows what is known about it. Closing the tab leaves it running.
 */
export function TerminalPage({ terminalId }: { terminalId: string }) {
  // rcode's own only needs its own processes read.
  const isOwn = useTerminalStore((state) =>
    Boolean(findGroup(state, terminalId))
  )
  const { terminals, isPending } = useTerminals(isOwn ? "own" : "computer")
  const terminal = terminals.find(({ id }) => id === terminalId)

  if (terminal?.kind === "own") return <OwnTerminal terminal={terminal} />
  if (terminal) return <TerminalDetails terminal={terminal} />
  if (isPending) return null
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <SquareTerminal />
        </EmptyMedia>
        <EmptyTitle>This terminal is closed</EmptyTitle>
        <EmptyDescription>What ran in it has ended.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button render={<Link to="/terminals" />} size="sm" variant="outline">
          All terminals
        </Button>
      </EmptyContent>
    </Empty>
  )
}

function OwnTerminal({ terminal }: { terminal: ListedTerminal }) {
  const { id, folder, servers, scope, running } = terminal
  const group = useTerminalStore((state) => findGroup(state, id))
  const pane = group?.panes.find((one) => one.id === id)
  const scopeName = useScopeName(scope)
  const { goTo } = useTabActions()
  const { stop, kill } = useTerminalActions()

  // Like opening a chat, it's there to type in.
  useEffect(() => requestTerminalFocus(id), [id])

  if (!group) return null
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b pr-2 pl-4">
        <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">
          {folder ? relativePath(folder, undefined) : terminal.shell}
        </span>
        {servers.slice(0, 3).map((server) => (
          <ServerChip key={server.port} server={server} />
        ))}
        <span className="flex-1" />
        {scopeName && scope && (
          <Button
            className="max-w-56 min-w-0 shrink text-muted-foreground hover:text-foreground"
            onClick={() => {
              revealTerminal(id)
              void goTo(scope)
            }}
            size="sm"
            title={`Show it in ${scopeName}`}
            variant="ghost"
          >
            <PanelBottom />
            <span className="truncate">{scopeName}</span>
          </Button>
        )}
        {running !== null && (
          <TopbarAction label="Stop" onClick={() => stop(terminal)}>
            <Square className="size-3 fill-current" />
          </TopbarAction>
        )}
        <TopbarAction
          className="hover:text-destructive"
          label="Kill terminal"
          onClick={() => kill(terminal)}
        >
          <Trash2 />
        </TopbarAction>
        <TerminalMore isInTab terminal={terminal} />
      </div>
      <div className="flex min-h-0 flex-1 pt-1">
        <Suspense>
          <TerminalView
            folder={pane?.folder}
            label={terminalName(terminal)}
            scope={group.scope}
            terminalId={id}
          />
        </Suspense>
      </div>
    </div>
  )
}
