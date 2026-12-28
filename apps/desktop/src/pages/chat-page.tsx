import { Button } from "@repo/ui/components/button"
import { cn } from "@repo/ui/lib/utils"
import { useNavigate } from "@tanstack/react-router"
import { Play } from "lucide-react"
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"

import { AccessPicker } from "@/components/chat/access-picker"
import { ChatContext } from "@/components/chat/chat-context"
import { ChatGreeting } from "@/components/chat/chat-greeting"
import { ChatThread } from "@/components/chat/chat-thread"
import { LimitNotice } from "@/components/chat/limit-notice"
import { PromptComposer } from "@/components/chat/prompt-composer"
import { ChatTray } from "@/components/chat/tray/chat-tray"
import { TrayItem } from "@/components/chat/tray/tray-item"
import { UsageControl } from "@/components/chat/usage-control"
import { AwayNotice } from "@/components/computers/away-notice"
import { MovedNotice } from "@/components/computers/moved-notice"
import { ComposerCat } from "@/components/mascot/composer-cat"
import { TasksProvider } from "@/contexts/chat/tasks-context"
import {
  newChatModelChoice,
  useAgentModels,
} from "@/hooks/agents/use-agent-models"
import { useChatActions } from "@/hooks/chat/use-chat-actions"
import { useChatTasks } from "@/hooks/chat/use-chat-tasks"
import { useFileDrop } from "@/hooks/chat/use-file-drop"
import { useMarkRead } from "@/hooks/chat/use-mark-read"
import { useOpenNewChat } from "@/hooks/chat/use-new-chat"
import { useWorkspaceChoice } from "@/hooks/worktrees/use-workspace-choice"
import { takeEntry } from "@/lib/chat/composer-entry"
import { onFocusComposer } from "@/lib/chat/composer-focus"
import {
  addDraftFiles,
  changeDraft,
  isWritten,
  removeDraftFile,
  takeDraft,
} from "@/lib/chat/drafts"
import { readTokens, type Written } from "@/lib/chat/mentions"
import { prefersReducedMotion, sendTiming, slideIn } from "@/lib/chat/motion"
import { resolveEffort } from "@/lib/chat/options"
import { changeLimit, linkPullRequest } from "@/lib/chat/organize"
import { otherFollowUp, usePreferences } from "@/lib/chat/preferences"
import {
  resendEdited,
  resumeLimited,
  resumeWork,
  sendPrompt,
  useChatStore,
  useSessionCommands,
  warmUp,
} from "@/lib/chat/store"
import {
  clearSuggestion,
  offeredSuggestion,
  useSuggestions,
} from "@/lib/chat/suggestions"
import { showError } from "@/lib/errors"
import { cancelTasksFrom, stopWork } from "@/lib/orchestration/runner"
import { pastedSecrets, sendPastedSecrets } from "@/lib/secrets/pasted"
import { placeOf } from "@/lib/worktrees/workspace"
import type { Access, ChatModel } from "@/models/chat"

const NO_GOAL = "This provider hasn’t advertised a native Goal command."
const triggerClass =
  "h-6 min-w-0 gap-1 px-2 text-xs font-normal text-muted-foreground"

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
  const draft = useChatStore(({ drafts }) => drafts[chatId])
  const folder = chat ? chat.folder : (draft ?? preferences).folder
  const { workspace, choose } = useWorkspaceChoice(chatId, folder)
  const isNewWorktree = !chat && workspace.kind === "new"
  const { worktree, branch } = chat ?? placeOf(workspace)

  const text = draft?.text ?? ""
  /** Where Home's composer was, when this chat was started there. */
  const [entry] = useState(() => (chat ? undefined : takeEntry(chatId)))
  /** Whether something was written here, instead of a while ago. */
  const [isWriting, setWriting] = useState(Boolean(entry))
  /** Whether Home's composer was sent on its way here, still to be sent. */
  const sendsOnArrival = useRef(entry?.send ?? false)
  const agents = useAgentModels()
  const choice = draft?.model
    ? draft
    : (lastPrompt ??
      newChatModelChoice(agents, preferences.newChatDefault, preferences))
  const model = choice.model
  const commands = useSessionCommands(chatId, model?.agent)
  const effort = model && resolveEffort(model, draft?.effort ?? choice.effort)
  const [access, setAccess] = useState<Access>(
    lastPrompt?.access ?? preferences.access
  )

  const tasks = useChatTasks(chatId)
  const { snooze, archive } = useChatActions()
  const openNewChat = useOpenNewChat()
  const saved = useChatStore((state) => state.saved)
  useMarkRead(chatId)

  const inputRef = useRef<HTMLTextAreaElement>(null)
  const pageRef = useRef<HTMLDivElement>(null)
  const dockRef = useRef<HTMLDivElement>(null)
  const setupRef = useRef<HTMLDivElement>(null)
  const dockFrom = useRef<number>(undefined)
  const originRef = useRef<number>(undefined)
  const { isDragging, ...dropEvents } = useFileDrop(addFiles)
  const docked = Boolean(chat)

  // A new chat is for writing, so its composer takes the focus when it opens,
  // and again when New chat is asked for while it's already open.
  useEffect(() => {
    const focus = () => inputRef.current?.focus({ preventScroll: true })
    const { [chatId]: opened } = useChatStore.getState().chats
    // So is one just branched off, until something is asked in it.
    const branchedAt = opened?.branchedFrom?.turnId
    if (!opened || (branchedAt && branchedAt === opened.turns.at(-1)?.id)) {
      focus()
    }
    return onFocusComposer(() => {
      if (!useChatStore.getState().chats[chatId]) focus()
    })
  }, [chatId])
  const status = chat?.turns.at(-1)?.status
  const isBusy = status === "running"
  const hasDraft = isWriting && isWritten(draft)
  const offered = useSuggestions((suggestions) => suggestions[chatId])
  const suggestion = preferences.suggestions
    ? offeredSuggestion(offered, chat, text)
    : undefined

  // Starting the agent takes about as long as writing a message, so by the
  // time it's sent there is nothing left to wait for.
  useEffect(() => {
    // In a worktree that isn't made yet, there is nowhere to start it.
    if (!hasDraft || !model || isNewWorktree) return
    const place = { folder, worktree, branch }
    warmUp(chatId, place, { model, effort, access })
  }, [
    hasDraft,
    chatId,
    folder,
    worktree,
    branch,
    isNewWorktree,
    model,
    effort,
    access,
  ])

  function addFiles(files: File[], hasFolder = false): void {
    setWriting(true)
    addDraftFiles(chatId, files, hasFolder)
  }

  /** Where a new chat works, which the next one starts with too. */
  function changeFolder(next: string | undefined): void {
    preferences.chooseFolder(next)
    if (draft) changeDraft(chatId, { folder: next })
  }

  /**
   * Sends the draft, reusing the URLs of its files. The alternate send does
   * the other follow-up behavior than the one in Settings.
   */
  // The latest send, for what runs after an animation.
  const sendRef = useRef(send)
  sendRef.current = send
  const isSavingSecrets = useRef(false)
  const [isLocked, setLocked] = useState(false)

  function canTakeGoal({ agent }: ChatModel): boolean {
    return (
      agent === "openai" ||
      agent === "claude" ||
      Boolean(commands?.some(({ name }) => name.replace(/^\//, "") === "goal"))
    )
  }

  function send(isAlternate = false): void {
    const written = readTokens(text, draft?.mentions)
    const input = inputRef.current
    const hasSecrets = pastedSecrets(chatId).length > 0
    if (
      !input ||
      (!isWritten(draft) && !hasSecrets) ||
      (!written.text && !draft?.attachments.length && !hasSecrets)
    )
      return
    if (written.mode === "goal" && !written.text) return
    // Sent by hand during the handoff: nothing is left to send on arrival.
    sendsOnArrival.current = false
    if (!model) {
      showError("Connect a provider in Settings to choose a model.")
      return
    }

    if (written.mode === "goal" && !canTakeGoal(model)) {
      showError(NO_GOAL)
      return
    }

    // Keys are saved first, and only their paths go in the message. When
    // saving fails nothing is sent, and they stay to send again.
    if (hasSecrets) {
      if (isSavingSecrets.current) return
      isSavingSecrets.current = true
      // 1Password can take a while to unlock, and what is typed meanwhile
      // would go with the draft.
      setLocked(true)
      void sendPastedSecrets(chatId, "")
        .then(
          // The page as it is by then, not as it was when send was pressed.
          (references) => sendKeptRef.current(references, isAlternate),
          (error: unknown) => showError(error, "Couldn’t keep the keys")
        )
        .finally(() => {
          isSavingSecrets.current = false
          setLocked(false)
        })
      return
    }
    sendWritten(written, isAlternate)
  }

  /**
   * Sends the draft with where its keys were kept. When the person left the
   * chat meanwhile, the draft waits there with them instead.
   */
  function sendKept(references: string, isAlternate: boolean): void {
    const latest = useChatStore.getState().drafts[chatId]
    const join = (text: string) =>
      [text.trimEnd(), references].filter(Boolean).join("\n")
    if (!inputRef.current || !model) {
      changeDraft(chatId, { text: join(latest?.text ?? "") })
      return
    }
    const written = readTokens(latest?.text ?? "", latest?.mentions)
    sendWritten({ ...written, text: join(written.text) }, isAlternate)
  }

  /** Sends what was written, and empties the draft. */
  function sendWritten(written: Written, isAlternate: boolean): void {
    const input = inputRef.current
    if (!input || !model) return
    // Sending empties the draft, and the chat to link exists only after it.
    const about = draft?.pullRequest

    // A follow-up that waits doesn't leave the composer.
    if (!isBusy) originRef.current = input.getBoundingClientRect().top
    dockFrom.current = dockRef.current?.getBoundingClientRect().bottom
    preferences.rememberModel(model, effort)
    sendPrompt(
      chatId,
      folder,
      {
        id: crypto.randomUUID(),
        ...written,
        attachments: takeDraft(chatId),
        model,
        effort,
        access,
      },
      isAlternate
        ? otherFollowUp(preferences.followUps)
        : preferences.followUps,
      workspace
    )
    if (about) linkPullRequest(chatId, about)
    input.focus({ preventScroll: true })
    if (!docked) {
      void navigate({ to: "/chats/$chatId", params: { chatId } })
    }
  }

  const sendKeptRef = useRef(sendKept)
  sendKeptRef.current = sendKept

  /** Sends a message again with another text and the composer's choices. */
  function edit(turnId: string, next: string): void {
    if (!model) {
      showError("Connect a provider in Settings to choose a model.")
      return
    }
    const sent = chat?.turns.find(({ id }) => id === turnId)?.prompt
    if (sent?.mode === "goal" && !canTakeGoal(model)) {
      showError(NO_GOAL)
      return
    }
    if (isBusy) return
    // Their answers would wake an agent that never handed them out.
    cancelTasksFrom(chatId, turnId)
    resendEdited(chatId, turnId, next, { model, effort, access })
    inputRef.current?.focus({ preventScroll: true })
  }
  const editRef = useRef(edit)
  editRef.current = edit
  const handleEdit = useCallback(
    (turnId: string, next: string) => editRef.current(turnId, next),
    []
  )

  /** Sends a continuation while leaving the draft in the composer. */
  function resume(): void {
    if (!model) return
    preferences.rememberModel(model, effort)
    resumeWork(chatId, { model, effort, access })
    inputRef.current?.focus({ preventScroll: true })
  }

  /** Goes on after a plan limit, also leaving the draft where it is. */
  function resumeAfterLimit(): void {
    if (!model) return
    preferences.rememberModel(model, effort)
    resumeLimited(chatId, { model, effort, access })
    inputRef.current?.focus({ preventScroll: true })
  }

  // The first send moves the composer to the bottom. It is the same element,
  // so it can start from where it was and stay usable on the way.
  useLayoutEffect(() => {
    const dock = dockRef.current
    const from = dockFrom.current
    if (!docked || !dock || from === undefined || prefersReducedMotion()) return
    slideIn(dock, from - dock.getBoundingClientRect().bottom)
  }, [docked])

  // Started on Home: the composer travels from where its pill was and grows
  // into this one, while the greeting and the setup controls come in.
  useLayoutEffect(() => {
    const input = inputRef.current
    if (!entry || !input) return
    // Sent on the way: it goes once, when the composer has arrived.
    const sendOnArrival = () => {
      if (!sendsOnArrival.current) return
      sendsOnArrival.current = false
      sendRef.current(false)
    }
    const end = input.value.length
    input.focus({ preventScroll: true })
    input.setSelectionRange(end, end)
    const page = pageRef.current
    const dock = dockRef.current
    const box = input
      .closest("[data-slot=input-group]")
      ?.getBoundingClientRect()
    if (!page || !dock || !box || prefersReducedMotion()) {
      window.setTimeout(sendOnArrival, 0)
      return
    }

    // The composer passes below the fold on its way, which mustn't scroll.
    page.style.overflow = "clip"
    const travel = dock.animate(
      [
        {
          transform: `translate(${entry.left - box.left}px, ${entry.top - box.top}px)`,
        },
        { transform: "none" },
      ],
      sendTiming
    )
    const comeIn = (element: Element | null | undefined, delay: number) =>
      element?.animate(
        [
          { opacity: 0, transform: "translateY(6px)" },
          { opacity: 1, transform: "none" },
        ],
        { ...sendTiming, delay, fill: "backwards" }
      )
    const running = [
      travel,
      comeIn(dock.querySelector("h1"), 120),
      comeIn(setupRef.current, 200),
    ]
    const restore = () => {
      page.style.overflow = ""
    }
    travel.addEventListener("finish", restore)
    travel.addEventListener("cancel", restore)
    travel.addEventListener("finish", sendOnArrival)
    // Setting up again measures the page at rest, not halfway.
    return () => {
      for (const animation of running) animation?.cancel()
    }
  }, [entry])

  /** Keeps the choice for new chats too. */
  function changeAccess(next: Access): void {
    setAccess(next)
    preferences.setAccess(next)
  }

  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col",
        // Docked, only the thread scrolls.
        docked ? "overflow-clip" : "scroll-fade overflow-y-auto"
      )}
      ref={pageRef}
      {...dropEvents}
    >
      {chat ? (
        <TasksProvider tasks={tasks}>
          <ChatThread chat={chat} onEdit={handleEdit} originRef={originRef} />
        </TasksProvider>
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
        {chat?.movedTo ? (
          <MovedNotice chatId={chatId} computer={chat.movedTo} />
        ) : (
          <>
            {status === "interrupted" && (
              <div className="pb-2">
                <Button
                  className="rounded-full"
                  disabled={!model}
                  onClick={resume}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <Play aria-hidden="true" />
                  Resume work
                </Button>
              </div>
            )}
            {/* The cat sits on whatever is on top of the composer. */}
            <div className="relative">
              <ComposerCat
                chatId={chatId}
                isWriting={Boolean(text.trim())}
                key={chatId}
              />
              {chat && <ChatTray chat={chat} tasks={tasks} />}
              {chat?.away && (
                <TrayItem key="away">
                  <AwayNotice away={chat.away} chatId={chatId} />
                </TrayItem>
              )}
              {chat?.limit && (
                <LimitNotice
                  limit={chat.limit}
                  onResume={resumeAfterLimit}
                  onResumeAtReset={(resumes) =>
                    changeLimit(chatId, { resumes })
                  }
                  onSnooze={() => void snooze(chatId)}
                />
              )}
              <PromptComposer
                agents={agents}
                enterFrom={entry?.metrics}
                attachments={draft?.attachments ?? []}
                docked={docked}
                effort={effort}
                inputRef={inputRef}
                isBusy={isBusy}
                isDragging={isDragging}
                model={model}
                folder={worktree ?? folder}
                commands={commands}
                mentions={draft?.mentions}
                chats={Object.values(saved).filter(
                  (item) => item.id !== chatId && !item.archivedAt
                )}
                onArchive={chat ? () => void archive([chatId]) : undefined}
                onNewChat={() => openNewChat(folder)}
                onAdd={addFiles}
                onEffortChange={(effort) =>
                  changeDraft(chatId, { model, effort })
                }
                onModelChange={(next) =>
                  changeDraft(chatId, {
                    model: next,
                    effort: next.id === model?.id ? effort : undefined,
                  })
                }
                onRemove={(id) => removeDraftFile(chatId, id)}
                onSend={send}
                onStop={() => stopWork(chatId)}
                onSuggestionDismiss={() => clearSuggestion(chatId)}
                suggestion={suggestion}
                onTextChange={(text, mentions) => {
                  setWriting(true)
                  changeDraft(chatId, { text, mentions })
                }}
                isLocked={isLocked}
                secretsDraft={chatId}
                text={text}
              />
            </div>
            <div
              className="flex items-center justify-between gap-2 pt-1.5 max-sm:flex-wrap max-sm:justify-end"
              ref={setupRef}
            >
              <ChatContext
                folder={folder}
                hidden={docked}
                onFolderChange={changeFolder}
                onWorkspaceChange={choose}
                workspace={workspace}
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
          </>
        )}
      </div>
      {!docked && <div className="min-h-4 flex-[3]" />}
    </div>
  )
}
