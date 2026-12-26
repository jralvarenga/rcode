import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import {
  AppWindow,
  Copy,
  Ellipsis,
  Maximize2,
  PanelBottom,
  Square,
  SquareTerminal,
  Trash2,
} from "lucide-react"

import { TakeoverIcon } from "@/components/terminal/takeover-icon"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useScopeName } from "@/hooks/terminal/use-scope-name"
import { useTerminalActions } from "@/hooks/terminal/use-terminal-actions"
import { showError } from "@/lib/errors"
import { appName, takeoverLabels, terminalName } from "@/lib/terminal/describe"
import { revealTerminal } from "@/lib/terminal/store"
import type { ListedTerminal } from "@/models/terminal"

interface Props {
  terminal: ListedTerminal
  /** Leaves out "Open in a tab", for one that is in its tab. */
  isInTab?: boolean
}

/** Everything that can be done with a terminal, in a menu. */
export function TerminalMore({ terminal, isInTab = false }: Props) {
  const { id, kind, scope, folder, commandLine, openAs, running } = terminal
  const { showInTab, open, takeOver, stop, kill, showApp } =
    useTerminalActions()
  const { goTo } = useTabActions()
  const scopeName = useScopeName(scope)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            aria-label={`More for ${terminalName(terminal)}`}
            className="text-muted-foreground hover:text-foreground"
            size="icon-sm"
            variant="ghost"
          />
        }
      >
        <Ellipsis />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-w-72 min-w-52">
        {!isInTab && (
          <DropdownMenuItem onSelect={() => showInTab(id)}>
            <Maximize2 />
            Open in a tab
          </DropdownMenuItem>
        )}
        {openAs && (
          <DropdownMenuItem onSelect={() => void takeOver(terminal)}>
            <TakeoverIcon kind={openAs} />
            {takeoverLabels[openAs]}
          </DropdownMenuItem>
        )}
        {scopeName && scope && (
          <DropdownMenuItem
            onSelect={() => {
              revealTerminal(id)
              void goTo(scope)
            }}
          >
            <PanelBottom />
            <span className="truncate">Show in {scopeName}</span>
          </DropdownMenuItem>
        )}
        {terminal.appPath && (
          <DropdownMenuItem onSelect={() => showApp(terminal)}>
            <AppWindow />
            Show {appName(terminal)}
          </DropdownMenuItem>
        )}
        {folder && (
          <DropdownMenuItem
            onSelect={() => open(folder, undefined, scope ?? undefined)}
          >
            <SquareTerminal />
            New terminal here
          </DropdownMenuItem>
        )}
        {commandLine && (
          <DropdownMenuItem
            onSelect={() =>
              void navigator.clipboard
                .writeText(commandLine)
                .catch((error: unknown) => showError(error, "Couldn’t copy"))
            }
          >
            <Copy />
            Copy command
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        {running !== null && (
          <DropdownMenuItem onSelect={() => stop(terminal)}>
            <Square className="scale-75 fill-current" />
            Stop
          </DropdownMenuItem>
        )}
        {kind !== "agent" && (
          <DropdownMenuItem
            onSelect={() => kill(terminal)}
            variant="destructive"
          >
            <Trash2 />
            Kill terminal
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
