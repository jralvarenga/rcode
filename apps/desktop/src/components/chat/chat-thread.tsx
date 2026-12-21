import { Bubble, BubbleContent } from "@repo/ui/components/bubble"
import {
  Message,
  MessageContent,
  MessageGroup,
  MessageHeader,
} from "@repo/ui/components/message"
import { Fragment, useLayoutEffect, useRef } from "react"

import { AgentIcon } from "@/components/agent-icon"
import { AttachmentTile } from "@/components/chat/attachment-tile"
import { agentNames } from "@/lib/chat/options"
import type { ChatMessage } from "@/models/chat"

interface Props {
  messages: ChatMessage[]
}

/** Renders local user messages and one quiet notice in lieu of an agent session. */
export function ChatThread({ messages }: Props) {
  const threadRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const thread = threadRef.current
    if (thread && messages.length) thread.scrollTop = thread.scrollHeight
  }, [messages.length])

  return (
    <div
      aria-label="Conversation"
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain [view-transition-name:chat-thread]"
      ref={threadRef}
      role="log"
    >
      <MessageGroup className="gap-6 px-1 pt-5 pb-4">
        {messages.map(({ attachments, id, model, text }) => (
          <Fragment key={id}>
            <Message align="end">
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
            <Message>
              <MessageContent className="gap-1.5">
                <MessageHeader className="gap-2">
                  <AgentIcon agent={model.agent} />
                  {model.name}
                </MessageHeader>
                <Bubble variant="ghost">
                  <BubbleContent className="text-base text-muted-foreground">
                    {agentNames[model.agent]} isn’t connected yet. Agent
                    sessions arrive in M1.
                  </BubbleContent>
                </Bubble>
              </MessageContent>
            </Message>
          </Fragment>
        ))}
      </MessageGroup>
    </div>
  )
}
