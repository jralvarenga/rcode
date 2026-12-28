import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@repo/ui/components/message-scroller"
import { Fragment } from "react"
import { ChatReply } from "@/components/chat/reply/chat-reply"
import { UserMessage } from "@/components/chat/user-message"
import { WorkspaceProvider } from "@/contexts/chat/workspace-context"
import type { ChatTurn } from "@/models/chat"

interface Props {
  chatId: string
  folder: string | undefined
  projectFolder: string | undefined
  turns: ChatTurn[]
}

/** A side chat's questions and answers, following the reply as it grows. */
export function SideChatThread({
  chatId,
  folder,
  projectFolder,
  turns,
}: Props) {
  const last = turns.at(-1)
  const isBusy = last?.status === "running"
  return (
    <WorkspaceProvider
      chatId={chatId}
      folder={folder}
      projectFolder={projectFolder}
    >
      <MessageScrollerProvider
        autoScroll
        defaultScrollPosition="last-anchor"
        scrollPreviousItemPeek={24}
      >
        <MessageScroller className="min-h-0 flex-1">
          <MessageScrollerViewport
            aria-label="Side chat"
            className="[scrollbar-gutter:auto]"
          >
            <MessageScrollerContent className="mx-auto w-full max-w-[688px] gap-6 px-6 pt-6 pb-8">
              {turns.map((turn, index) => (
                <Fragment key={turn.id}>
                  {turn.prompt && (
                    <MessageScrollerItem messageId={turn.id} scrollAnchor>
                      <UserMessage
                        isBusy={isBusy}
                        onEdit={undefined}
                        prompt={turn.prompt}
                        sentAt={turn.startedAt}
                      />
                    </MessageScrollerItem>
                  )}
                  <MessageScrollerItem messageId={`${turn.id}-reply`}>
                    <ChatReply
                      chatId={chatId}
                      folder={folder}
                      isBlocked={false}
                      isBusy={isBusy}
                      isLast={turn === last}
                      isLimited={false}
                      onRetry={undefined}
                      onUndo={undefined}
                      showsActions={false}
                      showsModel={index === 0}
                      turn={turn}
                    />
                  </MessageScrollerItem>
                </Fragment>
              ))}
            </MessageScrollerContent>
          </MessageScrollerViewport>
          <MessageScrollerButton className="rounded-full shadow-sm" />
        </MessageScroller>
      </MessageScrollerProvider>
    </WorkspaceProvider>
  )
}
