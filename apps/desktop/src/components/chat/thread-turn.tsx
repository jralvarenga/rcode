import { MessageScrollerItem } from "@repo/ui/components/message-scroller"
import { cn } from "@repo/ui/lib/utils"
import { memo, useMemo } from "react"

import { BranchMarker } from "@/components/chat/branch-marker"
import { ModelCheckpoint } from "@/components/chat/model-checkpoint"
import { MoveMarker } from "@/components/chat/move-marker"
import { ChatReply } from "@/components/chat/reply/chat-reply"
import { UserMessage } from "@/components/chat/user-message"
import { WatchMessage } from "@/components/chat/watch/watch-message"
import { isSameTurnRow, type TurnRow } from "@/lib/chat/thread-rows"

interface Props {
  row: TurnRow
  chatId: string
  folder: string | undefined
  /** Sends a message again with another text. */
  onEdit: (turnId: string, text: string) => void
  onRetry: () => void
  /** Asks to go back to before a message. */
  onRewind: (turnId: string) => void
  onUndo: (turnId: string) => Promise<void>
  /** Takes the chat back to before another model took over. */
  onRestore: (turnId: string) => void
}

/**
 * One message of a conversation and what came of it: the checkpoint of a model
 * that took over, the message, its reply and the markers after it. It only
 * renders again when what it shows changes, so give it functions that stay the
 * same.
 */
export const ThreadTurn = memo(function ThreadTurn({
  row,
  chatId,
  folder,
  onEdit,
  onRetry,
  onRewind,
  onUndo,
  onRestore,
}: Props) {
  const { turn, isFixed } = row
  const { prompt } = turn
  // Moving messages would be cut off at the edges of their row.
  const className = cn(row.isNearEnd && "[content-visibility:visible]")
  const watched = useMemo(
    () => (prompt?.watch ? { ...prompt, watch: prompt.watch } : undefined),
    [prompt]
  )

  return (
    <>
      {row.switchesModel && (
        <MessageScrollerItem
          className={className}
          messageId={`${turn.id}-checkpoint`}
          scrollAnchor
        >
          <ModelCheckpoint
            model={turn.model}
            onRestore={isFixed ? undefined : () => onRestore(turn.id)}
          />
        </MessageScrollerItem>
      )}
      {prompt && (
        <MessageScrollerItem
          className={className}
          messageId={turn.id}
          scrollAnchor={!row.switchesModel}
        >
          {watched ? (
            <WatchMessage prompt={watched} turn={turn} />
          ) : (
            <UserMessage
              onEdit={isFixed ? undefined : onEdit}
              prompt={prompt}
              sentAt={turn.startedAt}
            />
          )}
        </MessageScrollerItem>
      )}
      <MessageScrollerItem className={className} messageId={`${turn.id}-reply`}>
        <ChatReply
          chatId={chatId}
          folder={folder}
          isBlocked={row.isBlocked}
          preparing={row.preparing}
          isLast={row.isLast}
          isLimited={row.isLimited}
          onRetry={isFixed ? undefined : onRetry}
          onRewind={row.canRewind ? onRewind : undefined}
          onUndo={row.canUndo ? onUndo : undefined}
          showsModel={row.showsModel}
          turn={turn}
        />
      </MessageScrollerItem>
      {row.moves.map((move) => (
        <MessageScrollerItem
          className={className}
          key={move.at}
          messageId={`${turn.id}-move-${move.at}`}
        >
          <MoveMarker move={move} />
        </MessageScrollerItem>
      ))}
      {row.branchedFrom && (
        <MessageScrollerItem
          className={className}
          messageId={`${turn.id}-branch`}
        >
          <BranchMarker origin={row.branchedFrom} />
        </MessageScrollerItem>
      )}
    </>
  )
}, isSameTurn)

function isSameTurn(a: Props, b: Props): boolean {
  return (
    a.chatId === b.chatId &&
    a.folder === b.folder &&
    a.onEdit === b.onEdit &&
    a.onRetry === b.onRetry &&
    a.onRewind === b.onRewind &&
    a.onUndo === b.onUndo &&
    a.onRestore === b.onRestore &&
    isSameTurnRow(a.row, b.row)
  )
}
