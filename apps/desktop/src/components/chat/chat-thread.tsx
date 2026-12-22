import { Bubble, BubbleContent } from "@repo/ui/components/bubble"
import {
  Message,
  MessageContent,
  MessageGroup,
  MessageHeader,
} from "@repo/ui/components/message"
import { Fragment, type RefObject } from "react"

import { AgentIcon } from "@/components/agent-icon"
import { AttachmentTile } from "@/components/chat/attachment-tile"
import { useSendMotion } from "@/hooks/chat/use-send-motion"
import { agentNames } from "@/lib/chat/options"
import type { ChatMessage } from "@/models/chat"

interface Props {
  messages: ChatMessage[]
  /** The top of the draft in the viewport when it was sent. */
  originRef: RefObject<number>
}

/** Renders local user messages and one quiet notice in lieu of an agent session. */
export function ChatThread({ messages, originRef }: Props) {
  const { scrollerRef, listRef, onScroll } = useSendMotion({
    count: messages.length,
    originRef,
  })

  return (
    <div
      aria-label="Conversation"
      className="min-h-0 flex-1 scroll-fade overflow-y-auto overscroll-contain"
      onScroll={onScroll}
      ref={scrollerRef}
      role="log"
    >
      {/* Clips messages on their way in, so they never add scroll height. */}
      <div className="min-h-full overflow-clip">
        <MessageGroup className="gap-6 px-1 pt-5 pb-4" ref={listRef}>
          {messages.map(({ attachments, id, model, text }) => (
            <Fragment key={id}>
              <Message align="end" data-sent="">
                <MessageContent className="items-end">
                  {attachments.length > 0 && (
                    <div className="flex max-w-full flex-wrap items-start justify-end gap-1.5">
                      {attachments.map((attachment) => (
                        <AttachmentTile
                          attachment={attachment}
                          key={attachment.id}
                        />
                      ))}
                    </div>
                  )}
                  {text && (
                    <Bubble align="end" variant="muted">
                      <BubbleContent className="text-base whitespace-pre-wrap">
                        {text}
                      </BubbleContent>
                    </Bubble>
                  )}
                </MessageContent>
              </Message>
              <Message data-reply="">
                <MessageContent className="gap-1.5">
                  <MessageHeader className="gap-2">
                    {model ? (
                      <>
                        <AgentIcon agent={model.agent} />
                        {model.name}
                      </>
                    ) : (
                      "No model"
                    )}
                  </MessageHeader>
                  <Bubble variant="ghost">
                    <BubbleContent className="text-base text-muted-foreground">
                      {model
                        ? `rcode can’t send messages to ${agentNames[model.agent]} yet. Agent sessions arrive in M1.`
                        : "Connect a provider in Settings to choose a model. Agent sessions arrive in M1."}
                    </BubbleContent>
                  </Bubble>
                </MessageContent>
              </Message>
            </Fragment>
          ))}
        </MessageGroup>
      </div>
    </div>
  )
}
