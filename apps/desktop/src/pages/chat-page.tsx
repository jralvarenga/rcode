import { cn } from "@repo/ui/lib/utils"
import { useNavigate } from "@tanstack/react-router"
import { useEffect, useLayoutEffect, useRef, useState } from "react"

import { AccessPicker } from "@/components/chat/access-picker"
import { ChatContext } from "@/components/chat/chat-context"
import { ChatGreeting } from "@/components/chat/chat-greeting"
import { ChatThread } from "@/components/chat/chat-thread"
import { PromptComposer } from "@/components/chat/prompt-composer"
import { ChatTray } from "@/components/chat/tray/chat-tray"
import { UsageControl } from "@/components/chat/usage-control"
import {
  pickDefaultModel,
  useAgentModels,
} from "@/hooks/agents/use-agent-models"
import { useDraftAttachments } from "@/hooks/chat/use-draft-attachments"
import { useFileDrop } from "@/hooks/chat/use-file-drop"
import { prefersReducedMotion, slideIn } from "@/lib/chat/motion"
import { resolveEffort } from "@/lib/chat/options"
import { usePreferences } from "@/lib/chat/preferences"
import { sendPrompt, stop, useChatStore, warmUp } from "@/lib/chat/store"
import type { Access, ChatModel } from "@/models/chat"

const triggerClass = "h-7 min-w-0 gap-1 px-2 font-normal text-muted-foreground"

interface Props {
  chatId: string
}

/**
 * A chat, from its empty start to a long conversation. It is the same page
 * for both, so the first message moves the composer instead of replacing it.
 */
export function ChatPage({ chatId }: Props) {
  const navigate = useNavigate()
  const chat = useChatStore(({ chats }) => chats[chatId])
  const lastPrompt = chat?.turns.findLast(({ prompt }) => prompt)?.prompt
  const preferences = usePreferences()
  const folder = chat ? chat.folder : preferences.folder

  const [text, setText] = useState("")
  const [error, setError] = useState("")
  const agents = useAgentModels()
  const [chosenModel, setModel] = useState<ChatModel | undefined>(
    lastPrompt?.model
  )
  const model = chosenModel ?? pickDefaultModel(agents)
  const [chosenEffort, setEffort] = useState(lastPrompt?.effort)
  // Keeps the chosen effort for as long as the model supports it.
  const effort = model && resolveEffort(model, chosenEffort)
  const [access, setAccess] = useState<Access>(
    lastPrompt?.access ?? preferences.access
  )

  const inputRef = useRef<HTMLTextAreaElement>(null)
  const dockRef = useRef<HTMLDivElement>(null)
  const dockFrom = useRef<number>(undefined)
  const originRef = useRef<number>(undefined)
  const draft = useDraftAttachments()
  const { isDragging, ...dropEvents } = useFileDrop(draft.add)
  const docked = Boolean(chat)
  const isBusy = chat?.turns.at(-1)?.status === "running"
  const hasDraft = Boolean(text.trim() || draft.attachments.length)

  // Starting the agent takes about as long as writing a message, so by the
  // time it's sent there is nothing left to wait for.
  useEffect(() => {
    if (hasDraft && model) warmUp(chatId, folder, { model, effort, access })
  }, [hasDraft, chatId, folder, model, effort, access])

  /** Sends the draft, reusing the URLs of its files. */
  function send(): void {
    const body = text.trim()
    const input = inputRef.current
    if (!input || (!body && !draft.attachments.length)) return
    if (!model) {
      setError("Connect a provider in Settings to choose a model.")
      return
    }

    // A follow-up that waits doesn't leave the composer.
    if (!isBusy) originRef.current = input.getBoundingClientRect().top
    dockFrom.current = dockRef.current?.getBoundingClientRect().bottom
    setError("")
    setText("")
    sendPrompt(chatId, folder, {
      id: crypto.randomUUID(),
      text: body,
      attachments: draft.take(),
      model,
      effort,
      access,
    })
    input.focus({ preventScroll: true })
    if (!docked) {
      void navigate({ to: "/chats/$chatId", params: { chatId } })
    }
  }

  // The first send moves the composer to the bottom. It is the same element,
  // so it can start from where it was and stay usable on the way.
  useLayoutEffect(() => {
    const dock = dockRef.current
    const from = dockFrom.current
    if (!docked || !dock || from === undefined || prefersReducedMotion()) return
    slideIn(dock, from - dock.getBoundingClientRect().bottom)
  }, [docked])

  /** Keeps the choice for new chats, except the one that turns off asking. */
  function changeAccess(next: Access): void {
    setAccess(next)
    if (next !== "full") preferences.setAccess(next)
  }

  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col",
        // Docked, only the thread scrolls.
        docked ? "overflow-clip" : "scroll-fade overflow-y-auto"
      )}
      {...dropEvents}
    >
      {chat ? (
        <ChatThread chat={chat} originRef={originRef} />
      ) : (
        <div className="min-h-4 flex-[2]" />
      )}
      <div
        className={cn(
          "relative mx-auto w-full max-w-[688px] shrink-0 px-6",
          docked && "pb-1.5"
        )}
        ref={dockRef}
      >
        <ChatGreeting hidden={docked} />
        {chat && <ChatTray chat={chat} />}
        <PromptComposer
          agents={agents}
          attachments={draft.attachments}
          docked={docked}
          effort={effort}
          inputRef={inputRef}
          isBusy={isBusy}
          isDragging={isDragging}
          model={model}
          notice={error || draft.notice}
          onAdd={draft.add}
          onEffortChange={setEffort}
          onModelChange={setModel}
          onRemove={draft.remove}
          onSend={send}
          onStop={() => stop(chatId)}
          onTextChange={setText}
          text={text}
        />
        <div className="flex items-center justify-between gap-2 pt-1.5">
          <ChatContext
            hidden={docked}
            onError={setError}
            triggerClassName={triggerClass}
          />
          <div className="flex shrink-0 items-center gap-0.5">
            <AccessPicker
              agent={model?.agent}
              className={triggerClass}
              onChange={changeAccess}
              value={access}
            />
            <UsageControl
              context={
                chat?.turns.at(-1)?.model.agent === model?.agent
                  ? chat?.context
                  : undefined
              }
              model={model}
            />
          </div>
        </div>
      </div>
      {!docked && <div className="min-h-4 flex-[3]" />}
    </div>
  )
}
