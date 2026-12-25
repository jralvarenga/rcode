import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
} from "@repo/ui/components/context-menu"
import {
  ArrowDownToLine,
  ClipboardPaste,
  Columns2,
  Copy,
  Eraser,
  Maximize2,
  MessageSquarePlus,
  Rows2,
  Search,
  TextSelect,
  X,
} from "lucide-react"

import { focusComposer } from "@/lib/chat/composer-focus"
import { changeDraft } from "@/lib/chat/drafts"
import { useChatStore } from "@/lib/chat/store"
import { isMac } from "@/lib/platform"
import { quoteOutput } from "@/lib/terminal/describe"
import { requestTerminalFocus } from "@/lib/terminal/focus"
import type { SplitDirection } from "@/lib/terminal/groups"
import { findIn, requestClose } from "@/lib/terminal/store"
import { copySelection, getSurface, pasteInto } from "@/lib/terminal/surface"

interface Props {
  terminalId: string
  hasSelection: boolean
  /** The open chat, which selected output can be added to. */
  chatId?: string
  /** Splits the terminal, where there is room for more. */
  onSplit?: (direction: SplitDirection) => void
  onOpenInTab?: () => void
}

const keys = (mac: string, other: string) =>
  isMac ? mac : `Ctrl+Shift+${other}`

/** What can be done with a terminal, from a right-click in it. */
export function TerminalMenu({
  terminalId,
  hasSelection,
  chatId,
  onSplit,
  onOpenInTab,
}: Props) {
  function addToChat(id: string): void {
    const text = getSurface(terminalId)?.terminal.getSelection()
    if (!text?.trim()) return
    const written = useChatStore.getState().drafts[id]?.text.trimEnd() ?? ""
    const quote = quoteOutput(text)
    changeDraft(id, { text: written ? `${written}\n\n${quote}` : quote })
    focusComposer()
  }
  /** The menu takes the cursor, so what doesn't move it gives it back. */
  const andReturn = (run: () => unknown) => () => {
    run()
    requestTerminalFocus(terminalId)
  }
  const surface = () => getSurface(terminalId)

  return (
    <ContextMenuContent className="min-w-56" finalFocus="none">
      {chatId && (
        <>
          <ContextMenuItem
            disabled={!hasSelection}
            onSelect={() => addToChat(chatId)}
          >
            <MessageSquarePlus />
            Add to chat
          </ContextMenuItem>
          <ContextMenuSeparator />
        </>
      )}
      <ContextMenuItem
        disabled={!hasSelection}
        onSelect={andReturn(() => copySelection(terminalId))}
      >
        <Copy />
        Copy
        <ContextMenuShortcut>{keys("⌘C", "C")}</ContextMenuShortcut>
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => void pasteInto(terminalId)}>
        <ClipboardPaste />
        Paste
        <ContextMenuShortcut>{keys("⌘V", "V")}</ContextMenuShortcut>
      </ContextMenuItem>
      <ContextMenuItem
        onSelect={andReturn(() => surface()?.terminal.selectAll())}
      >
        <TextSelect />
        Select all
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={() => findIn(terminalId)}>
        <Search />
        Find
        <ContextMenuShortcut>{keys("⌘F", "F")}</ContextMenuShortcut>
      </ContextMenuItem>
      <ContextMenuItem
        onSelect={andReturn(() => surface()?.terminal.scrollToBottom())}
      >
        <ArrowDownToLine />
        Jump to latest
      </ContextMenuItem>
      <ContextMenuItem onSelect={andReturn(() => surface()?.clear())}>
        <Eraser />
        Clear
        <ContextMenuShortcut>{keys("⌘K", "K")}</ContextMenuShortcut>
      </ContextMenuItem>
      <ContextMenuSeparator />
      {onSplit && (
        <>
          <ContextMenuItem onSelect={() => onSplit("row")}>
            <Columns2 />
            Split right
            <ContextMenuShortcut>{keys("⌘D", "D")}</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => onSplit("column")}>
            <Rows2 />
            Split down
            <ContextMenuShortcut>{keys("⌘⇧D", "E")}</ContextMenuShortcut>
          </ContextMenuItem>
        </>
      )}
      {onOpenInTab && (
        <ContextMenuItem onSelect={onOpenInTab}>
          <Maximize2 />
          Open in a tab
        </ContextMenuItem>
      )}
      {(onSplit || onOpenInTab) && <ContextMenuSeparator />}
      <ContextMenuItem onSelect={() => void requestClose(terminalId)}>
        <X />
        Close
        <ContextMenuShortcut>{keys("⌘W", "W")}</ContextMenuShortcut>
      </ContextMenuItem>
    </ContextMenuContent>
  )
}
