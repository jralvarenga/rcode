import { Bubble, BubbleContent } from "@repo/ui/components/bubble"
import { Message, MessageContent } from "@repo/ui/components/message"
import { memo } from "react"
import { AttachmentTile } from "@/components/chat/attachment-tile"
import { ReferenceIcon } from "@/components/chat/composer-reference"
import { SentBy } from "@/components/chat/sent-by"
import { modeMentions, splitReferences } from "@/lib/chat/mentions"
import type { Prompt } from "@/models/chat"

interface Props {
  prompt: Prompt
}

/** A message that was sent to the agent, with its files above the text. */
export const UserMessage = memo(function UserMessage({ prompt }: Props) {
  const { attachments, text, sentBy, mode, mentions } = prompt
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
        {(text || mode) && (
          <Bubble align="end" variant="muted">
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
                  mention ? (
                    <span
                      className="inline-flex max-w-full items-center gap-1 align-middle text-link"
                      key={`${offset}-${mention.id}`}
                      title={text}
                    >
                      <ReferenceIcon className="size-3.5" mention={mention} />
                      <span className="truncate">{mention.name}</span>
                    </span>
                  ) : (
                    <span key={`text-${offset}`}>{text}</span>
                  )
              )}
            </BubbleContent>
          </Bubble>
        )}
      </MessageContent>
    </Message>
  )
})
