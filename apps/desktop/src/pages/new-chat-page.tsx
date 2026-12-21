import { cn } from "@repo/ui/lib/utils"
import { useEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"

import { ChatContext } from "@/components/chat/chat-context"
import { ChatSuggestions } from "@/components/chat/chat-suggestions"
import { ChatThread } from "@/components/chat/chat-thread"
import { PromptComposer } from "@/components/chat/prompt-composer"
import { useDraftAttachments } from "@/hooks/chat/use-draft-attachments"
import { useFileDrop } from "@/hooks/chat/use-file-drop"
import { revokeAttachment } from "@/lib/chat/attachments"
import { defaultModel, resolveEffort } from "@/lib/chat/options"
import type {
  ChatAttachment,
  ChatMessage,
  ChatModel,
  Effort,
} from "@/models/chat"

/** Owns a local conversation until real agent sessions are available. */
export function NewChatPage() {
  const [text, setText] = useState("")
  const [model, setModel] = useState(defaultModel)
  const [effort, setEffort] = useState<Effort | undefined>("High")
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const sentAttachments = useRef<ChatAttachment[]>([])
  const docking = useRef(false)
  const draft = useDraftAttachments()
  const { isDragging, ...dropEvents } = useFileDrop(draft.add)
  const docked = messages.length > 0

  useEffect(() => {
    return () => {
      sentAttachments.current.forEach(revokeAttachment)
      sentAttachments.current = []
    }
  }, [])

  /** Retains the selected effort when the next model supports it. */
  function chooseModel(next: ChatModel): void {
    setModel(next)
    setEffort((current) => resolveEffort(next, current))
  }

  /** Appends a local message and animates the composer only on the first send. */
  function send(suggestion?: string): void {
    const sendingDraft = suggestion === undefined
    const body = (suggestion ?? text).trim()
    if (
      docking.current ||
      (!body && !(sendingDraft && draft.attachments.length))
    )
      return

    /** Transfers the draft files to the message without recreating their URLs. */
    function append(): void {
      // The route may have changed while the browser captured the old view.
      if (!inputRef.current) return
      const attachments = sendingDraft ? draft.take() : []
      sentAttachments.current.push(...attachments)
      const message = {
        id: crypto.randomUUID(),
        text: body,
        attachments,
        model,
      }
      setMessages((current) => [...current, message])
      if (sendingDraft) setText("")
      inputRef.current.focus({ preventScroll: true })
    }

    if (
      docked ||
      !document.startViewTransition ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      append()
      return
    }
    docking.current = true
    document.startViewTransition(() => {
      try {
        flushSync(append)
      } finally {
        docking.current = false
      }
    })
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto" {...dropEvents}>
      <div
        className={cn(
          "mx-auto flex min-h-full w-full max-w-[640px] flex-col px-6",
          docked ? "h-full min-h-0 pb-4" : "py-4"
        )}
      >
        {docked ? (
          <ChatThread messages={messages} />
        ) : (
          <div className="flex-[2]" />
        )}
        <div className="shrink-0">
          {!docked && <ChatContext />}
          <PromptComposer
            attachments={draft.attachments}
            docked={docked}
            effort={effort}
            inputRef={inputRef}
            isDragging={isDragging}
            model={model}
            notice={draft.notice}
            onAdd={draft.add}
            onEffortChange={setEffort}
            onModelChange={chooseModel}
            onRemove={draft.remove}
            onSend={send}
            onTextChange={setText}
            text={text}
          />
          {!docked && <ChatSuggestions onSend={send} />}
        </div>
        {!docked && <div className="flex-[3]" />}
      </div>
    </div>
  )
}
