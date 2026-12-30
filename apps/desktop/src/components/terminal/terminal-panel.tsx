import { cn } from "@repo/ui/lib/utils"
import { ChevronDown, Columns2, Maximize2, Plus, Rows2 } from "lucide-react"
import { Fragment, useMemo } from "react"

import { TerminalTab } from "@/components/terminal/terminal-tab"
import { TerminalView } from "@/components/terminal/terminal-view"
import { TopbarAction } from "@/components/topbar-action"
import { useShortcutLabels } from "@/hooks/shortcuts/use-shortcut"
import { useTerminalActions } from "@/hooks/terminal/use-terminal-actions"
import { toggleDrawer } from "@/hooks/terminal/use-terminal-keys"
import { useTerminals } from "@/hooks/terminal/use-terminals"
import {
  currentGroup,
  groupsOf,
  MAX_PANES,
  type SplitDirection,
} from "@/lib/terminal/groups"
import { openTerminal, splitFrom, useTerminalStore } from "@/lib/terminal/store"

interface Props {
  scope: string
  /** Where new terminals start. */
  folder?: string
  /** The open chat, which output can be added to. */
  chatId?: string
}

/** What the drawer holds: its tabs, and the terminals of the current one. */
export default function TerminalPanel({ scope, folder, chatId }: Props) {
  const layout = useTerminalStore()
  const { showInTab } = useTerminalActions()
  const { terminals } = useTerminals("live")
  const listed = useMemo(
    () => new Map(terminals.map((terminal) => [terminal.id, terminal])),
    [terminals]
  )
  const groups = groupsOf(layout, scope)
  const current = currentGroup(layout, scope)
  const isFull = !current || current.panes.length >= MAX_PANES
  const split = (id: string | undefined, direction: SplitDirection) => {
    if (id) splitFrom(id, direction, listed.get(id)?.folder ?? folder)
  }
  const [newKeys, rightKeys, downKeys, toggleKeys] = useShortcutLabels([
    "terminal.new",
    "terminal.splitRight",
    "terminal.splitDown",
    "terminal.toggle",
  ])

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-10 shrink-0 items-center gap-0.5 pr-2 pl-2">
        <ul
          aria-label="Terminals"
          className="flex min-w-0 scrollbar-none items-center gap-0.5 overflow-x-auto scroll-fade-x px-1"
        >
          {groups.map((group) => (
            <TerminalTab
              group={group}
              isCurrent={group === current}
              key={group.id}
              listed={listed}
            />
          ))}
        </ul>
        <TopbarAction
          label="New terminal"
          onClick={() => openTerminal(scope, folder)}
          shortcut={newKeys}
        >
          <Plus />
        </TopbarAction>
        <div className="flex-1" />
        <TopbarAction
          disabled={isFull}
          label="Split right"
          onClick={() => split(current?.activeId, "row")}
          shortcut={rightKeys}
        >
          <Columns2 />
        </TopbarAction>
        <TopbarAction
          disabled={isFull}
          label="Split down"
          onClick={() => split(current?.activeId, "column")}
          shortcut={downKeys}
        >
          <Rows2 />
        </TopbarAction>
        <TopbarAction
          disabled={!current}
          label="Open in a tab"
          onClick={() => {
            if (current) showInTab(current.activeId)
          }}
        >
          <Maximize2 />
        </TopbarAction>
        <TopbarAction
          label="Hide terminal"
          onClick={() => toggleDrawer(scope, folder)}
          shortcut={toggleKeys}
        >
          <ChevronDown />
        </TopbarAction>
      </div>
      {current && (
        <div
          className={cn(
            "flex min-h-0 flex-1",
            current.direction === "column" && "flex-col"
          )}
        >
          {current.panes.map(({ id, number, folder: start }, index) => (
            <Fragment key={id}>
              {index > 0 && (
                <div
                  aria-hidden="true"
                  className={cn(
                    "shrink-0 bg-border",
                    current.direction === "row" ? "mb-2 w-px" : "mx-3 h-px"
                  )}
                />
              )}
              <TerminalView
                chatId={chatId}
                folder={start}
                isDimmed={id !== current.activeId}
                label={listed.get(id)?.command ?? `Terminal ${number}`}
                onOpenInTab={() => showInTab(id)}
                onSplit={
                  isFull ? undefined : (direction) => split(id, direction)
                }
                scope={scope}
                terminalId={id}
              />
            </Fragment>
          ))}
        </div>
      )}
    </div>
  )
}
