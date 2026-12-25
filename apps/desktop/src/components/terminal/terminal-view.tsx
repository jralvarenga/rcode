import {
  ContextMenu,
  ContextMenuTrigger,
} from "@repo/ui/components/context-menu"
import { cn } from "@repo/ui/lib/utils"
import { useLayoutEffect, useRef, useState } from "react"

import { TerminalMenu } from "@/components/terminal/terminal-menu"
import { TerminalSearch } from "@/components/terminal/terminal-search"
import { takeTerminalFocus } from "@/lib/terminal/focus"
import type { SplitDirection } from "@/lib/terminal/groups"
import { markActive, useTerminalStore } from "@/lib/terminal/store"
import { attachTerminal, getSurface } from "@/lib/terminal/surface"

interface Props {
  terminalId: string
  label: string
  scope: string
  /** Where it starts. */
  folder?: string
  /** Fades it a little, beside the one the cursor was in last. */
  isDimmed?: boolean
  chatId?: string
  onSplit?: (direction: SplitDirection) => void
  /** Moves it to a tab of its own, unless it's in one. */
  onOpenInTab?: () => void
}

/** One of rcode's terminals, live. */
export function TerminalView({
  terminalId,
  label,
  scope,
  folder,
  isDimmed = false,
  chatId,
  onSplit,
  onOpenInTab,
}: Props) {
  const container = useRef<HTMLDivElement>(null)
  const [hasSelection, setHasSelection] = useState(false)
  const isFinding = useTerminalStore(({ finding }) => finding === terminalId)

  useLayoutEffect(() => {
    if (!container.current) return
    const detach = attachTerminal(
      terminalId,
      { scope, folder },
      container.current
    )
    takeTerminalFocus(terminalId)
    return detach
  }, [terminalId, scope, folder])

  return (
    <ContextMenu
      onOpenChange={(isOpen) => {
        if (!isOpen) return
        setHasSelection(
          getSurface(terminalId)?.terminal.hasSelection() ?? false
        )
      }}
    >
      <ContextMenuTrigger
        render={
          <section
            aria-label={`Terminal: ${label}`}
            className="relative min-h-0 min-w-0 flex-1 select-auto"
            data-terminal={terminalId}
            onFocus={() => markActive(terminalId)}
          />
        }
      >
        <div
          className={cn(
            "absolute inset-y-2 right-1 left-3 transition-opacity duration-150 motion-reduce:transition-none",
            isDimmed && "opacity-70"
          )}
          ref={container}
        />
        {isFinding && <TerminalSearch terminalId={terminalId} />}
      </ContextMenuTrigger>
      <TerminalMenu
        chatId={chatId}
        hasSelection={hasSelection}
        onOpenInTab={onOpenInTab}
        onSplit={onSplit}
        terminalId={terminalId}
      />
    </ContextMenu>
  )
}
