import { Bubble, BubbleContent } from "@repo/ui/components/bubble"
import { Message, MessageContent } from "@repo/ui/components/message"
import { Pencil, UserRound } from "lucide-react"
import { memo, useRef, useState } from "react"
import { AttachmentTile } from "@/components/chat/attachment-tile"
import { ChatReference } from "@/components/chat/chat-reference"
import { ReferenceIcon } from "@/components/chat/composer-reference"
import {
  CopyAction,
  MessageAction,
  MessageActions,
  MessageTime,
} from "@/components/chat/message-action"
import { MessageEditor } from "@/components/chat/message-editor"
import { SecretText } from "@/components/chat/secret-text"
import { SentBy } from "@/components/chat/sent-by"
import { LineCommentTile } from "@/components/line-comments/line-comment-tile"
import { modeMentions, splitReferences } from "@/lib/chat/mentions"
import type { Prompt } from "@/models/chat"

interface Props {
  prompt: Prompt
  sentAt: number
  /** Whether the agent is working, so the chat can't change under it. */
  isBusy: boolean
  /**
   * Sends it again with another text, in place of what came after it. Without
   * it the message can only be read.
   */
  onEdit: ((turnId: string, text: string) => void) | undefined
}

/**
 * A message that was sent to the agent, with its files above the text. Pointing
 * at it shows when it was sent, and copies or edits it.
 */
export const UserMessage = memo(function UserMessage({
  prompt,
  sentAt,
  isBusy,
  onEdit,
}: Props) {
  const {
    attachments,
    lineComments = [],
    text,
    sentBy,
    guest,
    mode,
    mentions,
  } = prompt
  // False after a cancel, when the pencil takes the focus back.
  const [isEditing, setIsEditing] = useState<boolean>()
  const bubbleRef = useRef<HTMLDivElement>(null)
  const [bubbleSize, setBubbleSize] = useState<DOMRect>()

  function edit(): void {
    setBubbleSize(bubbleRef.current?.getBoundingClientRect())
    setIsEditing(true)
  }

  return (
    <Message align="end" className="group/actions" data-sent={prompt.id}>
      <MessageContent className="items-end">
        {sentBy && <SentBy sender={sentBy} />}
        {guest && (
          <p className="flex max-w-[85%] items-center gap-1.5 px-1 text-xs text-muted-foreground">
            <UserRound aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="truncate">From {guest.name} (guest)</span>
          </p>
        )}
        {(attachments.length > 0 || lineComments.length > 0) && (
          <div className="flex max-w-full flex-wrap items-start justify-end gap-1.5">
            {attachments.map((attachment) => (
              <AttachmentTile attachment={attachment} key={attachment.id} />
            ))}
            {lineComments.map((comment) => (
              <LineCommentTile comment={comment} key={comment.id} />
            ))}
          </div>
        )}
        {isEditing && onEdit && (
          <MessageEditor
            allowsEmpty={
              (attachments.length > 0 || lineComments.length > 0) &&
              mode !== "goal"
            }
            from={bubbleSize}
            isBusy={isBusy}
            onCancel={() => setIsEditing(false)}
            onSend={(next) => onEdit(prompt.id, next)}
            secretsDraft={`edit:${prompt.id}`}
            text={text}
          />
        )}
        {!isEditing && (text || mode) && (
          <Bubble align="end" ref={bubbleRef} variant="muted">
            <BubbleContent className="rounded-2xl px-3.5 text-sm leading-relaxed whitespace-pre-wrap">
              {mode && (
                <span className="mr-2 inline-flex items-center gap-1 align-middle text-link">
                  <ReferenceIcon
                    className="size-3.5"
                    mention={modeMentions[mode]}
                  />
                  {modeMentions[mode].name}
                </span>
              )}
              {splitReferences(text, mentions).map(
                ({ text, mention, offset }) =>
                  mention?.kind === "chat" ? (
                    <ChatReference
                      key={`${offset}-${mention.id}`}
                      mention={mention}
                    />
                  ) : mention ? (
                    <span
                      className="inline-flex max-w-full items-center gap-1 align-middle text-link"
                      key={`${offset}-${mention.id}`}
                      title={text}
                    >
                      <ReferenceIcon className="size-3.5" mention={mention} />
                      <span className="truncate">{mention.name}</span>
                    </span>
                  ) : (
                    <span key={`text-${offset}`}>
                      <SecretText text={text} />
                    </span>
                  )
              )}
            </BubbleContent>
          </Bubble>
        )}
        {!isEditing && (
          <MessageActions className="-mt-1.5 -mr-1">
            <MessageTime at={sentAt} />
            {text && <CopyAction label="Copy message" text={text} />}
            {/* Another agent's words aren't the person's to change. */}
            {!sentBy && !guest && onEdit && (
              <MessageAction
                autoFocus={isEditing === false}
                label="Edit message"
                onClick={edit}
              >
                <Pencil />
              </MessageAction>
            )}
          </MessageActions>
        )}
      </MessageContent>
    </Message>
  )
})
