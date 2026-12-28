import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { Ellipsis, MessagesSquare, Trash2 } from "lucide-react"
import { useState } from "react"

import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { deleteChat } from "@/lib/chat/organize"
import { closeTabs } from "@/lib/chat/tabs"
import { showError } from "@/lib/errors"
import { keepSideChat } from "@/lib/side-chats/store"
import type { Conversation } from "@/models/chat"

/** What can be done with a side chat, at the end of the row over it. */
export function SideChatMenu({ chat }: { chat: Conversation }) {
  const { goTo } = useTabActions()
  const [isKeeping, setKeeping] = useState(false)
  const { id, sideOf } = chat
  const isBusy = chat.turns.at(-1)?.status === "running"

  function keep(): void {
    setKeeping(true)
    keepSideChat(id)
      .catch((error: unknown) =>
        showError(error, "Couldn’t keep the side chat")
      )
      .finally(() => setKeeping(false))
  }

  /** Goes back to its chat first, so the page never shows one that is gone. */
  async function remove(): Promise<void> {
    if (sideOf) await goTo(sideOf.chatId)
    closeTabs([id])
    deleteChat(id)
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            aria-label="Side chat actions"
            size="icon-sm"
            title="More"
            variant="ghost"
          />
        }
      >
        <Ellipsis />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem disabled={isBusy || isKeeping} onClick={keep}>
          <MessagesSquare />
          Keep as chat
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => void remove()} variant="destructive">
          <Trash2 />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
