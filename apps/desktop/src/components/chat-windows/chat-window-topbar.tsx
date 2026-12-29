import { PanelLeftOpen } from "lucide-react"
import type { ReactNode } from "react"

import { TopbarAction } from "@/components/topbar-action"
import { useChatStore } from "@/lib/chat/store"
import { returnToMainWindow } from "@/lib/chat-windows/store"

/**
 * A chat window's header, level with the traffic lights: the chat's title,
 * its actions, and the way back to the main window. Its empty space drags the
 * window.
 */
export function ChatWindowTopbar({
  chatId,
  children,
}: {
  chatId: string
  children: ReactNode
}) {
  const title = useChatStore(({ chats }) => chats[chatId]?.title)

  return (
    <header
      data-tauri-drag-region
      className="flex h-10 shrink-0 items-center gap-0.5 pr-2 pl-20 select-none"
    >
      <h1
        data-tauri-drag-region
        className="min-w-0 flex-1 truncate px-1 text-sm font-medium"
      >
        {title || "New chat"}
      </h1>
      {children}
      <TopbarAction
        label="Return to main window"
        onClick={() => returnToMainWindow(chatId)}
      >
        <PanelLeftOpen />
      </TopbarAction>
    </header>
  )
}
