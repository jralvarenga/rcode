import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@repo/ui/components/message-scroller"
import { memo, type RefObject, useCallback, useMemo, useState } from "react"
import { ChatOutline } from "@/components/chat/chat-outline"
import { FoundMessage } from "@/components/chat/found-message"
import { RewindDialog } from "@/components/chat/rewind-dialog"
import { SettledMarker } from "@/components/chat/settled-marker"
import { ThreadTurn } from "@/components/chat/thread-turn"
import { ArrivalProvider } from "@/contexts/chat/arrival-context"
import { BusyProvider } from "@/contexts/chat/busy-context"
import { WorkspaceProvider } from "@/contexts/chat/workspace-context"
import { useSendMotion } from "@/hooks/chat/use-send-motion"
import { isSettled, listOpenChat } from "@/lib/chat/list"
import { findAsked } from "@/lib/chat/rewind"
import { restore, retry, undoTurn, useChatStore } from "@/lib/chat/store"
import { describeTurns } from "@/lib/chat/thread-rows"
import { folderChatOf } from "@/lib/side-chats/context"
import { workFolder } from "@/lib/worktrees/workspace"

interface Props {
  chatId: string
  /** The top of the draft in the viewport when it was sent. */
  originRef: RefObject<number | undefined>
  /** Sends a message again with another text. It must stay the same function. */
  onEdit: (turnId: string, text: string) => void
  /** Called once a message is back in the composer. */
  onRewound: () => void
  /** Brings the chat back after it was settled. */
  onUnsettle: () => void
}

/**
 * The messages of a chat. A new one settles near the top and its reply grows
 * below it, so nothing moves while reading. Past the bottom edge the view
 * follows the reply, until the reader scrolls away. It reads the chat itself
 * and only renders again when the chat changes, so give it functions that stay
 * the same.
 */
export const ChatThread = memo(function ChatThread({
  chatId,
  originRef,
  onEdit,
  onRewound,
  onUnsettle,
}: Props) {
  const chat = useChatStore(({ chats }) => chats[chatId])
  // The first message is sent just before this mounts.
  const [openedAt] = useState(() => Date.now() - 1000)
  const turns = chat?.turns ?? []
  const last = turns.at(-1)
  const isNew = Boolean(last && last.startedAt >= openedAt)
  const { contentRef, onScroll } = useSendMotion({
    lastId: last?.id,
    isNew,
    originRef,
  })
  const isBusy = last?.status === "running"
  const rows = useMemo(() => (chat ? describeTurns(chat) : []), [chat])
  const handleRestore = useCallback(
    (turnId: string) => restore(chatId, turnId),
    [chatId]
  )
  const handleRetry = useCallback(() => retry(chatId), [chatId])
  const handleUndo = useCallback(
    (turnId: string) => undoTurn(chatId, turnId),
    [chatId]
  )
  /** The message to go back to, while it's asked. */
  const [rewinding, setRewinding] = useState<string>()
  const handleRewind = useCallback((turnId: string) => setRewinding(turnId), [])
  if (!chat) return null
  const folder = workFolder(chat)

  return (
    <WorkspaceProvider
      chatId={chatId}
      folder={folder}
      folderChatId={folderChatOf(chat)}
      projectFolder={chat.folder}
    >
      <BusyProvider isBusy={isBusy}>
        <ArrivalProvider startsNew={isNew}>
          <MessageScrollerProvider
            autoScroll
            defaultScrollPosition="last-anchor"
            scrollPreviousItemPeek={24}
          >
            <MessageScroller className="min-h-0 flex-1">
              <MessageScrollerViewport
                aria-label="Conversation"
                className="[scrollbar-gutter:auto]"
                onScroll={onScroll}
              >
                <MessageScrollerContent
                  className="mx-auto w-full max-w-[688px] gap-6 px-6 pt-6 pb-8"
                  ref={contentRef}
                >
                  {rows.map((row) => (
                    <ThreadTurn
                      chatId={chatId}
                      folder={folder}
                      key={row.turn.id}
                      onEdit={onEdit}
                      onRestore={handleRestore}
                      onRetry={handleRetry}
                      onRewind={handleRewind}
                      onUndo={handleUndo}
                      row={row}
                    />
                  ))}
                  {chat.settledAt && isSettled(listOpenChat(chat)) && (
                    <MessageScrollerItem
                      className="[content-visibility:visible]"
                      messageId={`${chatId}-settled`}
                    >
                      <SettledMarker
                        onUnsettle={onUnsettle}
                        settledAt={chat.settledAt}
                      />
                    </MessageScrollerItem>
                  )}
                </MessageScrollerContent>
              </MessageScrollerViewport>
              <ChatOutline turns={turns} />
              <FoundMessage chatId={chatId} turns={turns} />
              <MessageScrollerButton className="rounded-full shadow-sm" />
            </MessageScroller>
          </MessageScrollerProvider>
        </ArrivalProvider>
      </BusyProvider>
      <RewindDialog
        chat={chat}
        onClose={() => setRewinding(undefined)}
        onRewound={onRewound}
        turn={rewinding ? findAsked(turns, rewinding) : undefined}
      />
    </WorkspaceProvider>
  )
})
