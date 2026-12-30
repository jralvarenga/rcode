import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@repo/ui/components/message-scroller"
import { cn } from "@repo/ui/lib/utils"
import { Fragment, type RefObject, useCallback, useState } from "react"
import { BranchMarker } from "@/components/chat/branch-marker"
import { ChatOutline } from "@/components/chat/chat-outline"
import { ModelCheckpoint } from "@/components/chat/model-checkpoint"
import { ChatReply } from "@/components/chat/reply/chat-reply"
import { SettledMarker } from "@/components/chat/settled-marker"
import { UserMessage } from "@/components/chat/user-message"
import { WatchMessage } from "@/components/chat/watch/watch-message"
import { ArrivalProvider } from "@/contexts/chat/arrival-context"
import { WorkspaceProvider } from "@/contexts/chat/workspace-context"
import { useSendMotion } from "@/hooks/chat/use-send-motion"
import { isSettled, listOpenChat } from "@/lib/chat/list"
import { restore, retry, undoTurn } from "@/lib/chat/store"
import { workFolder } from "@/lib/worktrees/workspace"
import type { Conversation } from "@/models/chat"

interface Props {
  chat: Conversation
  /** The top of the draft in the viewport when it was sent. */
  originRef: RefObject<number | undefined>
  /** Sends a message again with another text. It must stay the same function. */
  onEdit: (turnId: string, text: string) => void
  /** Brings the chat back after it was settled. */
  onUnsettle: () => void
}

/**
 * The messages of a chat. A new one settles near the top and its reply grows
 * below it, so nothing moves while reading. Past the bottom edge the view
 * follows the reply, until the reader scrolls away.
 */
export function ChatThread({ chat, originRef, onEdit, onUnsettle }: Props) {
  // The first message is sent just before this mounts.
  const [openedAt] = useState(() => Date.now() - 1000)
  const { id: chatId, turns } = chat
  const last = turns.at(-1)
  const isNew = Boolean(last && last.startedAt >= openedAt)
  const { contentRef, onScroll } = useSendMotion({
    lastId: last?.id,
    isNew,
    originRef,
  })
  const isBusy = last?.status === "running"
  const handleRetry = useCallback(() => retry(chatId), [chatId])
  const handleUndo = useCallback(
    (turnId: string) => undoTurn(chatId, turnId),
    [chatId]
  )

  return (
    <WorkspaceProvider
      chatId={chatId}
      folder={workFolder(chat)}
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
                            onRestore={() => restore(chatId, turn.id)}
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
                              onEdit={onEdit}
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
                          onRetry={handleRetry}
                          onUndo={handleUndo}
                          showsModel={index === 0}
                          turn={turn}
                        />
                      </MessageScrollerItem>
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
            <MessageScrollerButton className="rounded-full shadow-sm" />
          </MessageScroller>
        </MessageScrollerProvider>
      </ArrivalProvider>
    </WorkspaceProvider>
  )
}
