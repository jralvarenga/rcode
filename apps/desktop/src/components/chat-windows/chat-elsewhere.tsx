import { Button } from "@repo/ui/components/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@repo/ui/components/empty"
import { AppWindow } from "lucide-react"

import { closeChatWindow, showChatWindow } from "@/lib/chat-windows/store"

/** What the main window shows for a chat that is open in its own window. */
export function ChatElsewhere({ chatId }: { chatId: string }) {
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <AppWindow />
        </EmptyMedia>
        <EmptyTitle>This chat is in its own window</EmptyTitle>
        <EmptyDescription>
          Its agent goes on there. Bring it back to work on it here.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="flex-row justify-center">
        <Button size="sm" onClick={() => closeChatWindow(chatId)}>
          Bring back
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => showChatWindow(chatId)}
        >
          Show window
        </Button>
      </EmptyContent>
    </Empty>
  )
}
