import { useIsMobile } from "@repo/ui/hooks/use-mobile"
import { useNavigate } from "@tanstack/react-router"
import { useEffect, useRef } from "react"

import {
  captureComposer,
  PromptComposer,
} from "@/components/chat/prompt-composer"
import { ComposerCat } from "@/components/mascot/composer-cat"
import {
  newChatModelChoice,
  useAgentModels,
} from "@/hooks/agents/use-agent-models"
import { useFileDrop } from "@/hooks/chat/use-file-drop"
import { useOpenNewChat } from "@/hooks/chat/use-new-chat"
import { useProjectSettings } from "@/hooks/projects/use-project-settings"
import { handOver } from "@/lib/chat/composer-entry"
import {
  addDraftFiles,
  changeDraft,
  removeDraftFile,
  removeLineComment,
} from "@/lib/chat/drafts"
import { composerTrigger } from "@/lib/chat/mentions"
import { prefersReducedMotion } from "@/lib/chat/motion"
import { resolveEffort } from "@/lib/chat/options"
import { usePreferences } from "@/lib/chat/preferences"
import { useChatStore } from "@/lib/chat/store"
import { usePastedSecrets } from "@/lib/secrets/pasted"

/** How long Home takes to fade before New chat takes over. */
export const LEAVE_MS = 160

interface Props {
  /** Called once, when writing starts and Home begins to leave. */
  onLeave: () => void
}

/**
 * Home's pill. It writes the next new chat, and the moment something is
 * written it hands its place and shape to New chat, whose composer grows out
 * of it. It's the same draft, so nothing typed on the way is lost.
 */
export function HomeComposer({ onLeave }: Props) {
  const navigate = useNavigate()
  const isMobile = useIsMobile()
  const openNewChat = useOpenNewChat()
  const chatId = useChatStore((state) => state.draftId)
  const draft = useChatStore(({ drafts }) => drafts[chatId])
  const preferences = usePreferences()
  const agents = useAgentModels()
  const { newChatDefault } = useProjectSettings(
    draft ? draft.folder : preferences.folder
  ).values
  const choice = draft?.model
    ? draft
    : newChatModelChoice(agents, newChatDefault, preferences)
  const model = choice.model
  const effort = model && resolveEffort(model, draft?.effort ?? choice.effort)
  const wrapRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const isLeaving = useRef(false)
  /** Whether Enter was pressed on the way, so New chat sends on arrival. */
  const wantsSend = useRef(false)
  const { isDragging, ...dropEvents } = useFileDrop(addFiles)

  /** Fades Home, then opens New chat where the pill was. */
  function leave(): void {
    if (isLeaving.current) return
    isLeaving.current = true
    onLeave()
    const go = () => {
      const form = wrapRef.current?.querySelector("form") ?? null
      const box = form
        ?.querySelector("[data-slot=input-group]")
        ?.getBoundingClientRect()
      const metrics = captureComposer(form)
      if (box && metrics) {
        handOver({
          chatId,
          top: box.top,
          left: box.left,
          metrics,
          send: wantsSend.current,
        })
      }
      void navigate({ to: "/new", search: (search) => search })
    }
    if (prefersReducedMotion()) go()
    else window.setTimeout(go, LEAVE_MS)
  }

  // A key held out of the text is something written too.
  const leaveRef = useRef(leave)
  leaveRef.current = leave
  useEffect(
    () =>
      usePastedSecrets.subscribe(({ byDraft }) => {
        if (byDraft[chatId]?.length) leaveRef.current()
      }),
    [chatId]
  )

  function addFiles(files: File[], hasFolder = false): void {
    addDraftFiles(chatId, files, hasFolder)
    if (useChatStore.getState().drafts[chatId]?.attachments.length) leave()
  }

  return (
    <div
      className="mx-auto w-full max-w-[688px] shrink-0 px-6 pt-2 pb-5"
      ref={wrapRef}
      {...dropEvents}
    >
      <div className="relative">
        <ComposerCat greets isWriting={false} />
        <PromptComposer
          agents={agents}
          attachments={draft?.attachments ?? []}
          lineComments={draft?.lineComments}
          docked
          effort={effort}
          inputRef={inputRef}
          isBusy={false}
          isDragging={isDragging}
          model={model}
          folder={draft ? draft.folder : preferences.folder}
          mentions={draft?.mentions}
          onNewChat={() =>
            openNewChat(draft ? draft.folder : preferences.folder)
          }
          onAdd={addFiles}
          onEffortChange={(next) =>
            changeDraft(chatId, { model, effort: next })
          }
          onModelChange={(next) =>
            changeDraft(chatId, {
              model: next,
              effort: next.id === model?.id ? effort : undefined,
            })
          }
          onRemove={(id) => removeDraftFile(chatId, id)}
          onRemoveLineComment={(id) => removeLineComment(chatId, id)}
          onSend={() => {
            wantsSend.current = true
            leave()
          }}
          onStop={() => undefined}
          onTextChange={(text, mentions) => {
            changeDraft(chatId, { text, mentions })
            if (
              text.trim() &&
              !composerTrigger(
                text,
                inputRef.current?.selectionEnd ?? text.length
              )
            )
              leave()
          }}
          secretsDraft={chatId}
          placeholder={
            isMobile
              ? "Message"
              : "Start a conversation. @ files, $ skills, / commands"
          }
          text={draft?.text ?? ""}
        />
      </div>
    </div>
  )
}
