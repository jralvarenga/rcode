import { cn } from "@repo/ui/lib/utils"
import { useEffect, useLayoutEffect, useRef, useState } from "react"

import { ChatContext } from "@/components/chat/chat-context"
import { ChatGreeting } from "@/components/chat/chat-greeting"
import { ChatThread } from "@/components/chat/chat-thread"
import { PromptComposer } from "@/components/chat/prompt-composer"
import { UsageControl } from "@/components/chat/usage-control"
import {
  pickDefaultModel,
  useAgentModels,
} from "@/hooks/agents/use-agent-models"
import { useDraftAttachments } from "@/hooks/chat/use-draft-attachments"
import { useFileDrop } from "@/hooks/chat/use-file-drop"
import { revokeAttachment } from "@/lib/chat/attachments"
import { prefersReducedMotion, slideIn } from "@/lib/chat/motion"
import { resolveEffort } from "@/lib/chat/options"
import type { ChatAttachment, ChatMessage, ChatModel } from "@/models/chat"

/** Owns a local conversation until real agent sessions are available. */
export function NewChatPage() {
  const [text, setText] = useState("")
  const agents = useAgentModels()
  const [chosenModel, setModel] = useState<ChatModel>()
  const model = chosenModel ?? pickDefaultModel(agents)
  const [chosenEffort, setEffort] = useState<string>()
  // Keeps the chosen effort for as long as the model supports it.
  const effort = model && resolveEffort(model, chosenEffort)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const sentAttachments = useRef<ChatAttachment[]>([])
  const dockRef = useRef<HTMLDivElement>(null)
  const dockFrom = useRef(0)
  const originRef = useRef(0)
  const draft = useDraftAttachments()
  const { isDragging, ...dropEvents } = useFileDrop(draft.add)
  const docked = messages.length > 0

  useEffect(() => {
    return () => {
      sentAttachments.current.forEach(revokeAttachment)
      sentAttachments.current = []
    }
  }, [])

  /** Moves the draft into the thread, reusing the URLs of its files. */
  function send(): void {
    const body = text.trim()
    const input = inputRef.current
    if (!input || (!body && !draft.attachments.length)) return

    originRef.current = input.getBoundingClientRect().top
    dockFrom.current = dockRef.current?.getBoundingClientRect().bottom ?? 0
    const attachments = draft.take()
    sentAttachments.current.push(...attachments)
    const message = { id: crypto.randomUUID(), text: body, attachments, model }
    setMessages((current) => [...current, message])
    setText("")
    input.focus({ preventScroll: true })
  }

  // The first send moves the composer to the bottom. It is the same element,
  // so it can start from where it was and stay usable on the way.
  useLayoutEffect(() => {
    const dock = dockRef.current
    if (!docked || !dock || prefersReducedMotion()) return
    slideIn(dock, dockFrom.current - dock.getBoundingClientRect().bottom)
  }, [docked])

  return (
    <div
      className={cn(
        "min-h-0 flex-1",
        // Docked, only the thread scrolls.
        docked ? "overflow-clip" : "scroll-fade overflow-y-auto"
      )}
      {...dropEvents}
    >
      <div
        className={cn(
          "mx-auto flex min-h-full w-full max-w-[640px] flex-col px-6",
          docked ? "h-full min-h-0 pb-1.5" : "py-4"
        )}
      >
        {docked ? (
          <ChatThread messages={messages} originRef={originRef} />
        ) : (
          <div className="flex-[2]" />
        )}
        <div className="relative shrink-0" ref={dockRef}>
          <ChatGreeting hidden={docked} />
          <PromptComposer
            agents={agents}
            attachments={draft.attachments}
            docked={docked}
            effort={effort}
            inputRef={inputRef}
            isDragging={isDragging}
            model={model}
            notice={draft.notice}
            onAdd={draft.add}
            onEffortChange={setEffort}
            onModelChange={setModel}
            onRemove={draft.remove}
            onSend={send}
            onTextChange={setText}
            text={text}
          />
          <div className="flex items-center justify-between gap-2 pt-1.5">
            <ChatContext hidden={docked} />
            <UsageControl model={model} />
          </div>
        </div>
        {!docked && <div className="flex-[3]" />}
      </div>
    </div>
  )
}
