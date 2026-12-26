import { Bubble, BubbleContent } from "@repo/ui/components/bubble"
import { Message, MessageContent } from "@repo/ui/components/message"
import { memo } from "react"
import { AttachmentTile } from "@/components/chat/attachment-tile"
import { SentBy } from "@/components/chat/sent-by"
import type { Prompt } from "@/models/chat"

interface Props {
  prompt: Prompt
}

/** A message that was sent to the agent, with its files above the text. */
export const UserMessage = memo(function UserMessage({ prompt }: Props) {
  const { attachments, text, sentBy } = prompt
  return (
    <Message align="end" data-sent={prompt.id}>
      <MessageContent className="items-end">
        {sentBy && <SentBy sender={sentBy} />}
        {attachments.length > 0 && (
          <div className="flex max-w-full flex-wrap items-start justify-end gap-1.5">
            {attachments.map((attachment) => (
              <AttachmentTile attachment={attachment} key={attachment.id} />
            ))}
          </div>
        )}
        {text && (
          <Bubble align="end" variant="muted">
            <BubbleContent className="rounded-2xl px-3.5 text-sm leading-relaxed whitespace-pre-wrap">
              {text}
            </BubbleContent>
          </Bubble>
        )}
      </MessageContent>
    </Message>
  )
})
