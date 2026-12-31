import { Button } from "@repo/ui/components/button"
import { toast } from "@repo/ui/components/toast"
import { cn } from "@repo/ui/lib/utils"
import { useNavigate } from "@tanstack/react-router"
import { Play } from "lucide-react"
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"

import { AccessPicker } from "@/components/chat/access-picker"
import { ChatContext } from "@/components/chat/chat-context"
import { ChatGreeting } from "@/components/chat/chat-greeting"
import { ChatOrigin } from "@/components/chat/chat-origin"
import { ChatThread } from "@/components/chat/chat-thread"
import { ComparisonNotice } from "@/components/chat/comparison-notice"
import { ComparisonRow } from "@/components/chat/comparison-row"
import { DraftComposer } from "@/components/chat/draft-composer"
import { LimitNotice } from "@/components/chat/limit-notice"
import { StashMenu } from "@/components/chat/stash-menu"
import { ChatTray } from "@/components/chat/tray/chat-tray"
import { TrayItem } from "@/components/chat/tray/tray-item"
import { UsageControl } from "@/components/chat/usage-control"
import { AwayNotice } from "@/components/computers/away-notice"
import { ChatComputer } from "@/components/computers/chat-computer"
import { MovedNotice } from "@/components/computers/moved-notice"
import { ComposerCat } from "@/components/mascot/composer-cat"
import { TasksProvider } from "@/contexts/chat/tasks-context"
import {
  newChatModelChoice,
  useAgentModels,
} from "@/hooks/agents/use-agent-models"
import { useChatActions } from "@/hooks/chat/use-chat-actions"
import { useChatHead } from "@/hooks/chat/use-chat-head"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useChatTasks } from "@/hooks/chat/use-chat-tasks"
import { useDraftHead } from "@/hooks/chat/use-draft-head"
import { useFileDrop } from "@/hooks/chat/use-file-drop"
import { useMarkRead } from "@/hooks/chat/use-mark-read"
import { useOpenNewChat } from "@/hooks/chat/use-new-chat"
import {
  checkProjectComputer,
  useChatComputer,
} from "@/hooks/computers/use-chat-computer"
import { useProjectSettings } from "@/hooks/projects/use-project-settings"
import { useHandler } from "@/hooks/use-handler"
import { useWorkspaceChoice } from "@/hooks/worktrees/use-workspace-choice"
import { comparedModels, type SeveralModels } from "@/lib/chat/comparison"
import { takeEntry } from "@/lib/chat/composer-entry"
import { onFocusComposer } from "@/lib/chat/composer-focus"
import {
  addDraftFiles,
  changeDraft,
  isWritten,
  removeDraftFile,
  removeLineComment,
  takeDraft,
} from "@/lib/chat/drafts"
import { readTokens, type Written } from "@/lib/chat/mentions"
import { prefersReducedMotion, sendTiming, slideIn } from "@/lib/chat/motion"
import { resolveEffort } from "@/lib/chat/options"
import {
  changeLimit,
  linkIssue,
  linkPullRequest,
  unsettleChat,
} from "@/lib/chat/organize"
import { otherFollowUp, usePreferences } from "@/lib/chat/preferences"
import { sendToModels } from "@/lib/chat/send-to-models"
import {
  resendEdited,
  resumeLimited,
  resumeWork,
  sendPrompt,
  useChatStore,
  useSessionCommands,
  warmUp,
} from "@/lib/chat/store"
import { clearSuggestion } from "@/lib/chat/suggestions"
import { checkoutLeftHere, HERE } from "@/lib/computers/balance"
import {
  bringDraftBack,
  dispatchProjectChat,
  packProjectPrompt,
} from "@/lib/computers/start-chat"
import { errorMessage, showError } from "@/lib/errors"
import { fetchGitStatus } from "@/lib/git/commands"
import { cancelTasksFrom, stopWork } from "@/lib/orchestration/runner"
import {
  pastedSecrets,
  sendPastedSecrets,
  useDraftSecrets,
} from "@/lib/secrets/pasted"
import { readSideQuestion } from "@/lib/side-chats/context"
import { askSideChat, startSideChat } from "@/lib/side-chats/store"
import { stashOrRestore } from "@/lib/stash/stash"
import {
  chooseCaptureWindow,
  useCanCapture,
} from "@/lib/window-capture/capture"
import { placeOf } from "@/lib/worktrees/workspace"
import type { Access, ChatAttachment, ChatModel, Prompt } from "@/models/chat"
import type { SentFile } from "@/models/computer"

const NO_GOAL = "This provider hasn’t advertised a native Goal command."
const NO_FILES: ChatAttachment[] = []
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
  // Only what the page shows of the chat, not every word an agent streams.
  const chat = useChatHead(chatId)
  const sideOf = chat?.sideOf
  /** Until it has messages, a side chat makes the choices of its chat. */
  const sidePrompt = useChatStore(
    ({ chats }) =>
      sideOf &&
      chats[sideOf.chatId]?.turns.findLast(({ prompt }) => prompt)?.prompt
  )
  const lastPrompt = chat?.lastPrompt ?? sidePrompt
  const preferences = usePreferences()
  // Its text is read by the composer, so typing doesn't render the page.
  const draft = useDraftHead(chatId)
  const folder = chat ? chat.folder : (draft ?? preferences).folder
  const { workspace, choose } = useWorkspaceChoice(chatId, folder)
  const settings = useProjectSettings(folder).values
  const isNewWorktree = !chat && workspace.kind === "new"
  const { worktree, branch } = chat ?? placeOf(workspace)

  /** Where Home's composer was, when this chat was started there. */
  const [entry] = useState(() => (chat ? undefined : takeEntry(chatId)))
  /** Whether something was written here, instead of a while ago. */
  const [isWriting, setWriting] = useState(Boolean(entry))
  /** Whether Home's composer was sent on its way here, still to be sent. */
  const sendsOnArrival = useRef(entry?.send ?? false)
  const agents = useAgentModels()
  const canCaptureWindow = useCanCapture()
  const choice = draft?.model
    ? draft
    : (lastPrompt ??
      newChatModelChoice(agents, settings.newChatDefault, preferences))
  const model = choice.model
  const commands = useSessionCommands(chatId, model?.agent)
  const effort = model && resolveEffort(model, draft?.effort ?? choice.effort)
  const [chosenAccess, setAccess] = useState<Access>()
  const access = chosenAccess ?? lastPrompt?.access ?? settings.access
  /** The models New chat sends to at once, while several are being chosen. */
  const several = chat ? undefined : draft?.models

  const target = model && { provider: model.agent, model: model.cliId, effort }
  const draftSecrets = useDraftSecrets(chatId)
  const routing = useChatComputer({
    folder,
    target,
    isNew: !chat && !several && !draft?.remoteStart,
    keepHere: Boolean(
      draft?.workspace ||
        draft?.lineComments?.length ||
        draft?.attachments.length ||
        draftSecrets.length
    ),
    selection: draft?.computerId,
  })
  const [isRouting, setRouting] = useState(false)
  const sendingRemote = useRef(false)
  const waitingForComputer = useRef<{ chatId: string; alternate: boolean }>(
    undefined
  )
  const currentChat = useRef<string | undefined>(chatId)
  useEffect(() => {
    currentChat.current = chatId
    return () => {
      currentChat.current = undefined
    }
  }, [chatId])

  const tasks = useChatTasks(chatId)
  const { snooze, archive } = useChatActions()
  const openNewChat = useOpenNewChat()
  const { openInTab } = useTabActions()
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
    if (
      !opened?.turns.length ||
      (branchedAt && branchedAt === opened.turns.at(-1)?.id)
    ) {
      focus()
    }
    return onFocusComposer(() => {
      if (!useChatStore.getState().chats[chatId]) focus()
    })
  }, [chatId])
  const status = chat?.status
  const isBusy = status === "running"
  const hasDraft = isWriting && Boolean(draft?.isWritten)

  // Starting the agent takes about as long as writing a message, so by the
  // time it's sent there is nothing left to wait for.
  useEffect(() => {
    // In a worktree that isn't made yet, there is nowhere to start it.
    if (
      !hasDraft ||
      !model ||
      isNewWorktree ||
      several ||
      routing.checking ||
      routing.computer ||
      draft?.remoteStart
    )
      return
    const place = { folder, worktree, branch }
    warmUp(chatId, place, { model, effort, access })
  }, [
    hasDraft,
    chatId,
    folder,
    worktree,
    branch,
    isNewWorktree,
    several,
    routing.checking,
    routing.computer,
    draft?.remoteStart,
    model,
    effort,
    access,
  ])

  /** Puts the cursor after what is written, once a stashed prompt is back. */
  function focusEnd(): void {
    requestAnimationFrame(() => {
      const input = inputRef.current
      if (!input) return
      input.focus({ preventScroll: true })
      input.setSelectionRange(input.value.length, input.value.length)
    })
  }

  function addFiles(files: File[], hasFolder = false): void {
    if (useChatStore.getState().drafts[chatId]?.remoteStart) return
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

  /** The chat side chats started here are about: a side chat has none. */
  const sideParent = sideOf?.chatId ?? chatId

  /** Shows a side chat in a tab of its own. Returns whether there was one. */
  function showSide(id: string | undefined): boolean {
    if (id) openInTab(id)
    else {
      showError("This chat’s worktree isn’t ready yet. Try again in a moment.")
    }
    return id !== undefined
  }

  useEffect(() => {
    const pending = waitingForComputer.current
    if (!pending || (pending.chatId === chatId && routing.checking)) return
    waitingForComputer.current = undefined
    setRouting(false)
    if (pending.chatId === chatId) sendRef.current(pending.alternate)
  }, [chatId, routing.checking])

  function send(isAlternate = false): void {
    if (sendingRemote.current || draft?.remoteStart) return
    // What is typed doesn't render the page, so it's read as it is now.
    const typed = useChatStore.getState().drafts[chatId]
    const text = typed?.text ?? ""
    // `/btw` is rcode's own: it never reaches this chat's agent.
    const side = chat ? readSideQuestion(text) : undefined
    // In an empty side chat, it's already where the question goes.
    const isAside = side !== undefined && Boolean(chat?.turnCount)
    const written = readTokens(side ?? text, typed?.mentions)
    const hasSecrets = pastedSecrets(chatId).length > 0
    if (isAside) {
      const isEmpty =
        !side &&
        !hasSecrets &&
        !draft?.attachments.length &&
        !draft?.lineComments?.length
      if (isEmpty) {
        if (showSide(startSideChat(sideParent))) takeDraft(chatId)
      } else if (hasSecrets && model) {
        keepSecrets(isAlternate)
      } else {
        sendAside(written)
      }
      return
    }
    const input = inputRef.current
    if (
      !input ||
      (!isWritten(typed) && !hasSecrets) ||
      (!written.text &&
        !draft?.attachments.length &&
        !draft?.lineComments?.length &&
        !hasSecrets)
    )
      return
    if (written.mode === "goal" && !written.text) return
    // Sent by hand during the handoff: nothing is left to send on arrival.
    sendsOnArrival.current = false
    if (several) {
      if (!canSendSeveral(written, several)) return
      if (hasSecrets) keepSecrets(isAlternate)
      else sendSeveral(written, several)
      return
    }
    if (!model) {
      showError("Connect a provider in Settings to choose a model.")
      return
    }

    if (written.mode === "goal" && !canTakeGoal(model)) {
      showError(NO_GOAL)
      return
    }

    if (hasSecrets) {
      if (routing.computer)
        sayLocal(routing.computer.name, "Pasted keys stay on this computer.")
      keepSecrets(isAlternate)
    } else if (routing.checking) {
      waitingForComputer.current = { chatId, alternate: isAlternate }
      setRouting(true)
    } else if (routing.computer && routing.place && folder && target) {
      void sendThere(written, isAlternate)
    } else {
      if (draft?.computerId && draft.computerId !== HERE) {
        sayLocal(
          "The selected computer",
          "It isn’t available for this project."
        )
      }
      sendWritten(written, isAlternate)
    }
  }

  /** Reports a preflight fallback before any prompt is sent. */
  function sayLocal(name: string, reason: string): void {
    toast.warning("Starting on this computer", {
      id: `chat-routing:${chatId}`,
      description: `${name} wasn’t used. ${reason}`,
    })
  }

  async function sendThere(
    written: Written,
    isAlternate: boolean
  ): Promise<void> {
    const { computer, place, automatic } = routing
    if (
      !computer ||
      !place ||
      !folder ||
      !target ||
      !model ||
      sendingRemote.current
    )
      return
    const startingDraft = useChatStore.getState().drafts[chatId]
    const prompt: Prompt = {
      id: crypto.randomUUID(),
      ...written,
      lineComments: draft?.lineComments,
      attachments: draft?.attachments ?? [],
      model,
      effort,
      access,
    }
    sendingRemote.current = true
    setRouting(true)
    try {
      let files: SentFile[]
      try {
        await checkProjectComputer(computer.id, place, target)
        files = await packProjectPrompt(prompt)
        if (automatic) {
          const left = checkoutLeftHere(await fetchGitStatus(folder))
          if (left) throw new Error(left)
        }
      } catch (problem) {
        if (startingDraft === useChatStore.getState().drafts[chatId]) {
          sayLocal(
            computer.name,
            problem instanceof Error ? problem.message : "It isn’t available."
          )
          sendWritten(written, isAlternate)
        }
        return
      }
      if (startingDraft !== useChatStore.getState().drafts[chatId]) return
      const pending = {
        computer: { id: computer.id, name: computer.name },
        place,
        prompt,
        pullRequest: draft?.pullRequest,
        issue: draft?.issue,
        isAutomatic: automatic || undefined,
      }
      preferences.rememberModel(model, effort)
      changeDraft(chatId, { remoteStart: pending })
      await finishRemote(pending, files)
    } finally {
      sendingRemote.current = false
      setRouting(false)
    }
  }

  async function retryRemote(): Promise<void> {
    if (!draft?.remoteStart || sendingRemote.current) return
    sendingRemote.current = true
    setRouting(true)
    try {
      await finishRemote(draft.remoteStart)
    } finally {
      sendingRemote.current = false
      setRouting(false)
    }
  }

  /** Writes the draft here again, unless its chat did start there. */
  async function bringBack(): Promise<void> {
    const pending = draft?.remoteStart
    if (!pending || sendingRemote.current) return
    sendingRemote.current = true
    setRouting(true)
    try {
      if (!(await bringDraftBack(chatId, pending))) await finishRemote(pending)
    } catch (problem) {
      showError(
        `${errorMessage(problem)} The chat may have started there. If that computer is gone, forget it in Settings → Remote access and try again.`,
        `Couldn’t ask ${pending.computer.name}`,
        { id: `chat-routing:${chatId}` }
      )
    } finally {
      sendingRemote.current = false
      setRouting(false)
    }
  }

  async function finishRemote(
    pending: NonNullable<typeof draft>["remoteStart"],
    files?: SentFile[]
  ): Promise<void> {
    if (!pending) return
    try {
      await dispatchProjectChat(chatId, folder, pending, files)
      if (currentChat.current === chatId) {
        void navigate({ to: "/chats/$chatId", params: { chatId } })
      }
    } catch (problem) {
      showError(
        problem,
        `Couldn’t confirm the chat on ${pending.computer.name}`,
        {
          id: `chat-routing:${chatId}`,
        }
      )
    }
  }

  /**
   * Saves the draft's keys, then sends it, wherever it goes. Only their paths
   * go in the message. When saving fails nothing is sent, and they stay to
   * send again.
   */
  function keepSecrets(isAlternate: boolean): void {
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
  }

  /**
   * Sends the draft with where its keys were kept. When the person left the
   * chat meanwhile, or it can't go out, the draft waits there with them.
   */
  function sendKept(references: string, isAlternate: boolean): void {
    const latest = useChatStore.getState().drafts[chatId]
    const join = (text: string) =>
      [text.trimEnd(), references].filter(Boolean).join("\n")
    const latestText = latest?.text ?? ""
    const side = chat?.turnCount ? readSideQuestion(latestText) : undefined
    const read = readTokens(side ?? latestText, latest?.mentions)
    const written = { ...read, text: join(read.text) }
    const isSent =
      inputRef.current !== null &&
      (side !== undefined
        ? sendAside(written)
        : several
          ? sendSeveral(written, several)
          : sendWritten(written, isAlternate))
    if (!isSent) changeDraft(chatId, { text: join(latestText) })
  }

  /** Asks what was written in a side chat. Returns whether it went out. */
  function sendAside(written: Written): boolean {
    if (!model) {
      showError("Connect a provider in Settings to choose a model.")
      return false
    }
    const prompt = {
      ...written,
      lineComments: draft?.lineComments,
      attachments: draft?.attachments ?? [],
      model,
      effort,
      access,
    }
    if (!showSide(askSideChat(sideParent, prompt))) return false
    takeDraft(chatId)
    return true
  }

  /** Sends what was written, and empties the draft. */
  function sendWritten(written: Written, isAlternate: boolean): boolean {
    const input = inputRef.current
    if (!input || !model) return false
    // Sending empties the draft, and the chat to link exists only after it.
    const about = draft?.pullRequest
    const issue = draft?.issue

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
        lineComments: draft?.lineComments,
        attachments: takeDraft(chatId),
        model,
        effort,
        access,
      },
      isAlternate ? otherFollowUp(settings.followUps) : settings.followUps,
      workspace
    )
    if (about) linkPullRequest(chatId, about)
    if (issue) linkIssue(chatId, issue)
    input.focus({ preventScroll: true })
    if (!docked) {
      void navigate({ to: "/chats/$chatId", params: { chatId } })
    }
    return true
  }

  const sendKeptRef = useRef(sendKept)
  sendKeptRef.current = sendKept

  /** Says why when what was written can't go to the models chosen. */
  function canSendSeveral(
    written: Written,
    chosen: NonNullable<typeof several>
  ): boolean {
    const models = comparedModels(chosen)
    if (!models) {
      showError("Choose at least two models, or turn off Several models.")
      return false
    }
    if (
      written.mode === "goal" &&
      !models.every(({ model }) => canTakeGoal(model))
    ) {
      showError(NO_GOAL)
      return false
    }
    return true
  }

  /** Sends the draft to each model chosen, in a chat of its own. */
  function sendSeveral(
    written: Written,
    chosen: NonNullable<typeof several>
  ): boolean {
    const models = comparedModels(chosen)
    if (!models || !canSendSeveral(written, chosen)) return false
    const about = draft?.pullRequest
    const issue = draft?.issue
    const input = inputRef.current
    if (input) originRef.current = input.getBoundingClientRect().top
    dockFrom.current = dockRef.current?.getBoundingClientRect().bottom
    sendToModels({
      pullRequest: about,
      issue,
      chatId,
      folder,
      workspace: draft?.workspace,
      prompt: {
        ...written,
        lineComments: draft?.lineComments,
        attachments: takeDraft(chatId),
        access,
      },
      models: models.map((choice) => ({
        model: choice.model,
        effort: resolveEffort(choice.model, choice.effort),
      })),
    })
    // The next new chat starts from one model again.
    changeDraft(chatId, { models: undefined })
    input?.focus({ preventScroll: true })
    void navigate({ to: "/chats/$chatId", params: { chatId } })
    return true
  }

  /** Sends a message again with another text and the composer's choices. */
  function edit(turnId: string, next: string): void {
    if (!model) {
      showError("Connect a provider in Settings to choose a model.")
      return
    }
    const sent = useChatStore
      .getState()
      .chats[chatId]?.turns.find(({ id }) => id === turnId)?.prompt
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
  const handleEdit = useHandler(edit)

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

  /** Its button goes away with it, so the composer takes the focus. */
  function unsettle(): void {
    unsettleChat(chatId)
    inputRef.current?.focus({ preventScroll: true })
  }

  /** Keeps the choice for new chats too. */
  function changeAccess(next: Access): void {
    setAccess(next)
    preferences.setAccess(next)
  }

  // The composer and the thread only render again when what they show changes,
  // so what they're given stays the same between renders.
  const focusComposer = useHandler(() =>
    inputRef.current?.focus({ preventScroll: true })
  )
  const handleUnsettle = useHandler(unsettle)
  const captureWindow = useHandler(() => void chooseCaptureWindow(chatId))
  const archiveChat = useHandler(() => void archive([chatId]))
  const newChat = useHandler(() => openNewChat(folder))
  const sideChat = useHandler(() => showSide(startSideChat(sideParent)))
  const handleAdd = useHandler(addFiles)
  const changeEffort = useHandler((effort: string) =>
    changeDraft(chatId, { model, effort })
  )
  const changeModel = useHandler((next: ChatModel) =>
    changeDraft(chatId, {
      model: next,
      effort: next.id === model?.id ? effort : undefined,
    })
  )
  const severalModels = useMemo<SeveralModels | undefined>(
    () =>
      docked
        ? undefined
        : {
            models: several,
            onChange: (models) => changeDraft(chatId, { models }),
          },
    [docked, several, chatId]
  )
  const removeFile = useHandler((id: string) => removeDraftFile(chatId, id))
  const removeComment = useHandler((id: string) =>
    removeLineComment(chatId, id)
  )
  const handleSend = useHandler(send)
  const stop = useHandler(() => stopWork(chatId))
  const stash = useHandler(() => void stashOrRestore(chatId).then(focusEnd))
  const dismissSuggestion = useHandler(() => clearSuggestion(chatId))
  const markWriting = useHandler(() => setWriting(true))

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
      {chat && <ChatOrigin chatId={chatId} />}
      {chat?.comparison && (
        <ComparisonRow chatId={chatId} comparison={chat.comparison} />
      )}
      {sideOf && !chat.turnCount ? (
        <div className="mx-auto flex min-h-0 w-full max-w-[688px] flex-1 flex-col justify-end gap-1 px-10 pb-4">
          <h1 className="text-sm font-medium">Ask about this chat</h1>
          <p className="text-sm text-muted-foreground">
            Get an answer without interrupting its agent.
          </p>
        </div>
      ) : chat ? (
        <TasksProvider tasks={tasks}>
          <ChatThread
            chatId={chatId}
            onEdit={handleEdit}
            onRewound={focusComposer}
            onUnsettle={handleUnsettle}
            originRef={originRef}
          />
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
        ) : draft?.remoteStart ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-sm">
            <span role="status">Send to {draft.remoteStart.computer.name}</span>
            <div className="flex items-center gap-2">
              <Button
                disabled={isRouting}
                onClick={() => void bringBack()}
                size="sm"
                variant="ghost"
              >
                Bring back here
              </Button>
              <Button
                disabled={isRouting}
                onClick={() => void retryRemote()}
                size="sm"
                variant="outline"
              >
                {isRouting ? "Sending…" : "Retry"}
              </Button>
            </div>
          </div>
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
            {/* Plain text has no edge for the cat to sit on, so it's outside. */}
            {several && <ComparisonNotice folder={folder} />}
            {/* The cat sits on whatever is on top of the composer. */}
            <div className="relative">
              <ComposerCat
                chatId={chatId}
                isWriting={Boolean(draft?.hasText)}
                key={chatId}
              />
              {chat && <ChatTray chatId={chatId} tasks={tasks} />}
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
              <DraftComposer
                agents={agents}
                enterFrom={entry?.metrics}
                attachments={draft?.attachments ?? NO_FILES}
                onCaptureWindow={canCaptureWindow ? captureWindow : undefined}
                lineComments={draft?.lineComments}
                docked={docked}
                effort={effort}
                inputRef={inputRef}
                isBusy={isBusy}
                isDragging={isDragging}
                model={model}
                folder={worktree ?? folder}
                commands={commands}
                chatId={chatId}
                onArchive={chat ? archiveChat : undefined}
                onNewChat={newChat}
                onSideChat={chat?.turnCount ? sideChat : undefined}
                onAdd={handleAdd}
                onEffortChange={changeEffort}
                onModelChange={changeModel}
                several={severalModels}
                onRemove={removeFile}
                onRemoveLineComment={removeComment}
                onSend={handleSend}
                onStop={stop}
                onStash={stash}
                onSuggestionDismiss={dismissSuggestion}
                placeholder={
                  sideOf && !chat.turnCount ? "Ask a side question" : undefined
                }
                showsSuggestion={preferences.suggestions}
                onWrite={markWriting}
                isLocked={isLocked || isRouting}
                secretsDraft={chatId}
              />
            </div>
            {routing.computer &&
              !routing.automatic &&
              (routing.leftHere || draft?.workspace) && (
                <p className="pt-2 text-xs text-muted-foreground" role="status">
                  {routing.leftHere ??
                    `${routing.computer.name} won’t use the checkout picked here. It starts from its own.`}
                </p>
              )}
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
                {routing.show && (
                  <ChatComputer
                    checking={routing.checking}
                    className={triggerClass}
                    computer={routing.computer}
                    computers={routing.available}
                    disabled={isRouting}
                    onChange={(computerId) =>
                      changeDraft(chatId, { computerId })
                    }
                    selected={draft?.computerId}
                  />
                )}
                <StashMenu
                  chatId={chatId}
                  className={triggerClass}
                  onRestored={focusEnd}
                />
                <AccessPicker
                  agent={model?.agent}
                  className={triggerClass}
                  onChange={changeAccess}
                  value={access}
                />
                <UsageControl
                  context={
                    chat?.lastAgent === model?.agent ? chat?.context : undefined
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
