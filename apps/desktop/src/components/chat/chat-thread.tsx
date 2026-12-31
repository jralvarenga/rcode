import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@repo/ui/components/message-scroller"
import { cn } from "@repo/ui/lib/utils"
import { Fragment, memo, type RefObject, useCallback, useState } from "react"
import { BranchMarker } from "@/components/chat/branch-marker"
import { ChatOutline } from "@/components/chat/chat-outline"
import { FoundMessage } from "@/components/chat/found-message"
import { ModelCheckpoint } from "@/components/chat/model-checkpoint"
import { MoveMarker } from "@/components/chat/move-marker"
import { ChatReply } from "@/components/chat/reply/chat-reply"
import { RewindDialog } from "@/components/chat/rewind-dialog"
import { SettledMarker } from "@/components/chat/settled-marker"
import { UserMessage } from "@/components/chat/user-message"
import { WatchMessage } from "@/components/chat/watch/watch-message"
import { ArrivalProvider } from "@/contexts/chat/arrival-context"
import { WorkspaceProvider } from "@/contexts/chat/workspace-context"
import { useSendMotion } from "@/hooks/chat/use-send-motion"
import { isSettled, listOpenChat } from "@/lib/chat/list"
import { isBeforeMove, movesAfter } from "@/lib/chat/moves"
import { findAsked, isAsked } from "@/lib/chat/rewind"
import { restore, retry, undoTurn, useChatStore } from "@/lib/chat/store"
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
  // Its agent and files are on another computer.
  const isFixed = Boolean(chat?.away || chat?.movedTo)
  const handleRetry = useCallback(() => retry(chatId), [chatId])
  const handleUndo = useCallback(
    (turnId: string) => undoTurn(chatId, turnId),
    [chatId]
  )
  /** The message to go back to, while it's asked. */
  const [rewinding, setRewinding] = useState<string>()
  const firstAsked = turns.findIndex(({ prompt }) => isAsked(prompt))
  const handleRewind = useCallback((turnId: string) => setRewinding(turnId), [])
  if (!chat) return null

  return (
    <WorkspaceProvider
      chatId={chatId}
      folder={workFolder(chat)}
      folderChatId={folderChatOf(chat)}
      projectFolder={chat.folder}
    >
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
                {turns.map((turn, index) => {
                  const isLast = turn === last
                  const before = turns[index - 1]
                  const isSwitch =
                    turn.prompt && before && before.model.id !== turn.model.id
                  // Moving messages would be cut off at the edges of their row.
                  const row = cn(
                    index >= turns.length - 2 && "[content-visibility:visible]"
                  )
                  return (
                    <Fragment key={turn.id}>
                      {isSwitch && (
                        <MessageScrollerItem
                          className={row}
                          messageId={`${turn.id}-checkpoint`}
                          scrollAnchor
                        >
                          <ModelCheckpoint
                            isBusy={isBusy}
                            model={turn.model}
                            onRestore={
                              isFixed
                                ? undefined
                                : () => restore(chatId, turn.id)
                            }
                          />
                        </MessageScrollerItem>
                      )}
                      {turn.prompt && (
                        <MessageScrollerItem
                          className={row}
                          messageId={turn.id}
                          scrollAnchor={!isSwitch}
                        >
                          {turn.prompt.watch ? (
                            <WatchMessage
                              prompt={{
                                ...turn.prompt,
                                watch: turn.prompt.watch,
                              }}
                              turn={turn}
                            />
                          ) : (
                            <UserMessage
                              isBusy={isBusy}
                              onEdit={isFixed ? undefined : onEdit}
                              prompt={turn.prompt}
                              sentAt={turn.startedAt}
                            />
                          )}
                        </MessageScrollerItem>
                      )}
                      <MessageScrollerItem
                        className={row}
                        messageId={`${turn.id}-reply`}
                      >
                        <ChatReply
                          chatId={chatId}
                          folder={workFolder(chat)}
                          isBlocked={isLast && chat.requests.length > 0}
                          preparing={isLast ? chat.preparing : undefined}
                          isBusy={isBusy}
                          isLast={isLast}
                          isLimited={isLast && chat.limit !== undefined}
                          onRetry={isFixed ? undefined : handleRetry}
                          onRewind={
                            isFixed || firstAsked < 0 || index < firstAsked
                              ? undefined
                              : handleRewind
                          }
                          onUndo={
                            isFixed || isBeforeMove(chat, turn)
                              ? undefined
                              : handleUndo
                          }
                          showsModel={index === 0}
                          turn={turn}
                        />
                      </MessageScrollerItem>
                      {movesAfter(chat, index).map((move) => (
                        <MessageScrollerItem
                          className={row}
                          key={move.at}
                          messageId={`${turn.id}-move-${move.at}`}
                        >
                          <MoveMarker move={move} />
                        </MessageScrollerItem>
                      ))}
                      {chat.branchedFrom?.turnId === turn.id && (
                        <MessageScrollerItem
                          className={row}
                          messageId={`${turn.id}-branch`}
                        >
                          <BranchMarker origin={chat.branchedFrom} />
                        </MessageScrollerItem>
                      )}
                    </Fragment>
                  )
                })}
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
      <RewindDialog
        chat={chat}
        onClose={() => setRewinding(undefined)}
        onRewound={onRewound}
        turn={rewinding ? findAsked(turns, rewinding) : undefined}
      />
    </WorkspaceProvider>
  )
})
