import { changeChats } from "@/lib/chat/change-chats"
import { canJoinGroup } from "@/lib/chat/grouping"
import {
  addToGroup,
  createGroup,
  editGroup,
  findGroup,
  removeFromGroup,
} from "@/lib/chat/groups"
import { openChat } from "@/lib/chat/history"
import { resolveEffort } from "@/lib/chat/options"
import {
  archiveChats,
  deleteChat,
  markChatRead,
  pinChat,
  renameChat,
  settleChats,
  snoozeChats,
  unarchiveChat,
  unsettleChat,
  wakeChats,
} from "@/lib/chat/organize"
import { moveToProject } from "@/lib/chat/project-move"
import {
  answer,
  endSession,
  finishQueued,
  moveChat,
  removeQueued,
  sendPrompt,
  startChat,
  steer,
  stop,
  useChatStore,
} from "@/lib/chat/store"
import { findProject } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
import { readModels, refreshProviders } from "@/lib/remote/config"
import {
  EFFORT_OPTION,
  fromRunId,
  NO_PROJECT_ID,
  toAccess,
  toAgent,
} from "@/lib/remote/names"
import { planningChats, setPlanning } from "@/lib/remote/plan-mode"
import { questionId } from "@/lib/remote/records"
import {
  chatChoice,
  type RemoteRequest,
  remoteRequests,
  toThread,
} from "@/lib/remote/threads"
import { claimUploads } from "@/lib/remote/uploads"
import { allChats, getChoice, getContext, setChoice } from "@/lib/remote/world"
import { fetchWorktrees } from "@/lib/worktrees/commands"
import type { SessionAnswer } from "@/models/agents/session"
import type { ChatModel, Conversation, Prompt, Workspace } from "@/models/chat"
import type { ChatGroup } from "@/models/chat-group"
import { type ProjectColor, projectColors } from "@/models/project"
import type {
  CommandOf,
  LaunchInput,
  ModelSelection,
  RemoteCommand,
  RemoteGroup,
} from "@/models/remote-protocol"

/** The names T3 Code's apps make up for branches, which rcode names itself. */
const MADE_UP_BRANCH = /^t3code\//

/** Reads a chat's messages, which must be there before anything is sent in it. */
export async function readChat(chatId: string): Promise<Conversation> {
  await openChat(chatId)
  const chat = useChatStore.getState().chats[chatId]
  if (!chat) throw new Error("This chat doesn’t exist anymore.")
  return chat
}

/** Does what a device asked for in a chat. */
export async function runCommand(command: RemoteCommand): Promise<void> {
  const { threadId } = command
  switch (command.type) {
    case "message.dispatch":
      return dispatchMessage(command)
    case "runtime-request.respond":
      return respond(command)
    case "run.interrupt": {
      const chat = await readChat(threadId)
      // One that ended meanwhile must not stop the next.
      if (chat.turns.at(-1)?.id === fromRunId(command.runId)) stop(threadId)
      return
    }
    case "thread.stop":
      await readChat(threadId)
      endSession(threadId)
      return
    case "thread.visit": {
      const { turns } = await readChat(threadId)
      const endedAt = turns.at(-1)?.endedAt ?? 0
      // A reply can end after the device last looked.
      if (Date.parse(command.visitedAt) >= endedAt) markChatRead(threadId)
      return
    }
    case "thread.model-selection.set": {
      const chat = await readChat(threadId)
      setChoice(threadId, await chooseModel(command.modelSelection, chat))
      return
    }
    case "thread.runtime-mode.set":
      requireChat(threadId)
      setChoice(threadId, { access: toAccess(command.runtimeMode) })
      return
    case "thread.metadata.update":
      return updateChat(command)
    case "thread.group.set":
      return setGroup(command)
    case "thread.workspace.move":
      return moveWorkspace(command)
    case "thread.interaction-mode.set":
      requireChat(threadId)
      return setPlanning(threadId, toPlanning(command.interactionMode))
    case "queued-run.cancel":
      await findQueued(threadId, command.runId)
      return removeQueued(threadId, fromRunId(command.runId))
    case "queued-run.edit":
      await findQueued(threadId, command.runId)
      return finishQueued(threadId, fromRunId(command.runId), command.text)
    case "queued-run.start":
      await findQueued(threadId, command.runId)
      return steer(threadId, fromRunId(command.runId))
    case "queued-message.promote-to-steer":
      await findQueued(threadId, command.queuedRunId)
      return steer(threadId, fromRunId(command.queuedRunId))
    case "queue.resume": {
      const next = (await readChat(threadId)).queue[0]
      if (next) steer(threadId, next.id)
      return
    }
    default:
      requireChat(threadId)
      return organize(command)
  }
}

/** The changes to how a chat is listed, which need none of its messages. */
function organize(
  command: Exclude<
    Extract<RemoteCommand, { type: `thread.${string}` }>,
    {
      type:
        | "thread.metadata.update"
        | "thread.group.set"
        | "thread.workspace.move"
    }
  >
): void {
  const { threadId } = command
  switch (command.type) {
    case "thread.archive":
      archiveChats([threadId])
      break
    case "thread.unarchive":
      unarchiveChat(threadId)
      break
    case "thread.delete":
      // Every chat rcode lists was sent, so none is unused.
      if (!command.onlyIfUnused) deleteChat(threadId)
      break
    case "thread.settle":
      settleChats([threadId])
      break
    case "thread.unsettle":
      unsettleChat(threadId)
      break
    case "thread.snooze": {
      const until = new Date(command.snoozedUntil)
      if (Number.isNaN(until.getTime())) {
        throw new Error("That isn’t a time rcode can snooze until.")
      }
      snoozeChats([threadId], until)
      break
    }
    case "thread.unsnooze":
      wakeChats([threadId], true)
      break
    case "thread.pin":
      pinChat(threadId, true)
      break
    case "thread.unpin":
      pinChat(threadId, false)
      break
    case "thread.mark-unread":
      changeChats([threadId], { isUnread: true })
      break
  }
}

/** Renames a chat, or moves it to a checkout that was just made for it. */
async function updateChat({
  threadId,
  title,
  branch,
  worktreePath,
}: CommandOf<"thread.metadata.update">): Promise<void> {
  requireChat(threadId)
  if (title === undefined && branch === undefined && worktreePath === undefined)
    throw new Error("rcode can’t change this about a chat.")
  if (title !== undefined) renameChat(threadId, title)
  // A chat follows whatever its checkout is on, so its branch says nothing new.
  if (worktreePath === undefined) return
  const { folder, worktree } = await readChat(threadId)
  const wanted = worktreePath === folder ? null : worktreePath
  if (!folder || (worktree ?? null) === wanted) return
  if (wanted === null) return moveChat(threadId, undefined)
  const found = (await fetchWorktrees(folder))?.find(
    ({ folder, path }) => folder === wanted || path === wanted
  )
  if (!found) throw new Error("This worktree doesn’t exist anymore.")
  moveChat(threadId, found.isCurrent ? undefined : found.folder)
}

/**
 * Puts a chat in a group, or takes it out with `null`, as T3 Code's
 * `thread.group.set` does: a group is joined by its id, made when rcode has
 * none with it, and renamed when its name is another. It's refused when the
 * chat isn't in `expectedGroup` anymore.
 */
async function setGroup({
  threadId,
  group,
  expectedGroup,
}: CommandOf<"thread.group.set">): Promise<void> {
  requireChat(threadId)
  const { chats, saved } = useChatStore.getState()
  const chat = chats[threadId] ?? saved[threadId]
  const current = findGroup(chat?.groupId)
  if (expectedGroup !== undefined && !isSameGroup(current, expectedGroup)) {
    throw new Error("The thread group changed.")
  }
  if (!group) return removeFromGroup([threadId])
  if (!chat || chat.archivedAt || !canJoinGroup(chat)) {
    throw new Error("This chat can’t be in a group.")
  }
  const color = groupColor(group)
  const found = findGroup(group.id)
  if (!found) {
    await createGroup({ ...group, color, chatIds: [threadId] })
    return
  }
  await editGroup(found.id, { name: group.name, color: color ?? null })
  addToGroup([threadId], found.id)
}

function isSameGroup(
  group: ChatGroup | undefined,
  expected: RemoteGroup | null
): boolean {
  return group?.id === expected?.id && group?.name === expected?.name
}

/** A color of the group's icon that rcode has, the only part it keeps. */
function groupColor({ icon }: RemoteGroup): ProjectColor | undefined {
  return projectColors.find((color) => color === icon?.color)
}

/**
 * Moves a chat to another project or to none, after T3 Code's
 * `thread.workspace.move`. Within its project it's a move to another of its
 * worktrees. It's refused when the chat isn't where the device saw it.
 */
async function moveWorkspace({
  commandId,
  threadId,
  projectId,
  worktreePath,
  expectedProjectId,
  expectedWorktreePath,
}: CommandOf<"thread.workspace.move">): Promise<void> {
  const chat = await readChat(threadId)
  const now = toThread(chat, getContext())
  if (
    now.projectId !== expectedProjectId ||
    (now.worktreePath ?? null) !== expectedWorktreePath
  ) {
    throw new Error("The chat moved meanwhile.")
  }
  if (projectId === now.projectId) {
    return updateChat({
      type: "thread.metadata.update",
      commandId,
      threadId,
      worktreePath: worktreePath ?? chat.folder ?? null,
    })
  }
  if (worktreePath !== null) {
    throw new Error("rcode moves a chat to another project’s main checkout.")
  }
  await moveToProject(threadId, projectFolder(projectId))
}

function requireChat(chatId: string): void {
  const { chats, saved } = useChatStore.getState()
  if (!chats[chatId] && !saved[chatId]) {
    throw new Error("This chat doesn’t exist anymore.")
  }
}

async function findQueued(chatId: string, runId: string): Promise<void> {
  const { queue } = await readChat(chatId)
  if (!queue.some(({ id }) => id === fromRunId(runId))) {
    throw new Error("That message was sent already.")
  }
}

async function dispatchMessage(
  command: CommandOf<"message.dispatch">
): Promise<void> {
  const { threadId, messageId, text, attachments } = command
  const chat = await readChat(threadId)
  if (hasMessage(chat, messageId)) return
  const choice = command.modelSelection
    ? await chooseModel(command.modelSelection, chat)
    : await currentChoice(chat)
  const { access } = chatChoice(chat, getContext())
  // Doing a plan is plain work, and the chat stops planning.
  const isPlan = !command.sourcePlanRef && planningChats().has(threadId)
  if (command.sourcePlanRef) setPlanning(threadId, false)
  const { deliveryIntent: intent, dispatchMode } = command
  const followUp =
    dispatchMode.type === "queue_after_active"
      ? "queue"
      : intent === "steer" ||
          intent === "restart" ||
          dispatchMode.type === "steer_active" ||
          dispatchMode.type === "restart_active"
        ? "steer"
        : undefined
  sendPrompt(
    threadId,
    chat.folder,
    {
      ...choice,
      id: messageId,
      text: requireText(text, attachments),
      attachments: claimUploads(
        threadId,
        messageId,
        attachments.map(({ id }) => id)
      ),
      access,
      ...(isPlan && { mode: "plan" as const }),
    },
    followUp
  )
  setChoice(threadId, undefined)
}

function hasMessage(chat: Conversation, id: string): boolean {
  return (
    chat.turns.some(({ prompt }) => prompt?.id === id) ||
    chat.queue.some((prompt) => prompt.id === id)
  )
}

function requireText(text: string, attachments: readonly unknown[]): string {
  if (!text.trim() && !attachments.length) {
    throw new Error("The message is empty.")
  }
  return text
}

/** Starts a chat with its first message, and returns its id. */
export async function launchChat(input: LaunchInput): Promise<string> {
  const { threadId = crypto.randomUUID(), initialMessage } = input
  const { chats, saved } = useChatStore.getState()
  if (!initialMessage) {
    throw new Error("rcode starts a chat with its first message. Write one.")
  }
  const { messageId = crypto.randomUUID(), text, attachments } = initialMessage
  const isPlan = toPlanning(input.interactionMode ?? "default")
  if (chats[threadId] || saved[threadId]) {
    // Older apps don't say, and leave the chat as it is.
    if (input.interactionMode !== undefined) setPlanning(threadId, isPlan)
    await dispatchMessage({
      type: "message.dispatch",
      commandId: input.commandId,
      threadId,
      messageId,
      text,
      attachments,
      modelSelection: input.modelSelection,
      dispatchMode: { type: "start_immediately" },
    })
    return threadId
  }
  const folder = projectFolder(input.projectId)
  const place = await choosePlace(folder, input)
  const choice = await chooseModel(input.modelSelection)
  const access = toAccess(input.runtimeMode)
  const chatId = await startChat({
    chatId: threadId,
    // rcode names it after its first message, like any other chat.
    title: input.generateTitle ? undefined : input.title,
    ...place,
    prompt: {
      ...choice,
      id: messageId,
      text: requireText(text, attachments),
      attachments: claimUploads(
        threadId,
        messageId,
        attachments.map(({ id }) => id)
      ),
      access,
      ...(isPlan && { mode: "plan" as const }),
    },
  })
  // It goes on planning, as in T3 Code, until it's turned off.
  if (isPlan) setPlanning(chatId, true)
  return chatId
}

/** Reads T3 Code's interaction mode. A mode rcode doesn't have is refused. */
function toPlanning(mode: string): boolean {
  if (mode === "plan" || mode === "default") return mode === "plan"
  throw new Error("rcode only has plan mode and the default one.")
}

/** The folder of a project apps list. Only those rcode knows can be used. */
function projectFolder(projectId: string): string | undefined {
  if (projectId === NO_PROJECT_ID) return undefined
  const { projects } = useProjectStore.getState()
  const project = projects.find(({ id }) => id === projectId)
  if (project?.folders[0]) return project.folders[0]
  if (allChats().some(({ folder }) => folder === projectId)) return projectId
  throw new Error("This project doesn’t exist anymore.")
}

/** Where a new chat works: the project's folder, or a worktree of it. */
async function choosePlace(
  folder: string | undefined,
  { workspaceStrategy: wanted }: LaunchInput
): Promise<{ folder: string | undefined; workspace: Workspace }> {
  const checkout = { folder, workspace: { kind: "checkout" as const } }
  if (!folder || wanted.type === "root") return checkout
  if (wanted.type === "worktree") {
    const { baseRef, branch, startFromOrigin } = wanted
    return {
      folder,
      workspace: {
        kind: "new",
        base: baseRef,
        branch: branch && !MADE_UP_BRANCH.test(branch) ? branch : undefined,
        isLocal: startFromOrigin === undefined ? undefined : !startFromOrigin,
      },
    }
  }
  const path = wanted.worktreePath
  const project = findProject(useProjectStore.getState().projects, folder)
  if (path === folder) return checkout
  if (project?.folders.includes(path)) return { ...checkout, folder: path }
  // A device can't have an agent work just anywhere.
  const worktree = (await fetchWorktrees(folder))?.find(
    (worktree) => worktree.folder === path || worktree.path === path
  )
  if (!worktree) throw new Error("This worktree doesn’t exist anymore.")
  if (worktree.isCurrent) return checkout
  const branch = worktree.branch ?? undefined
  return {
    folder,
    workspace: { kind: "worktree", path: worktree.folder, branch },
  }
}

type ModelChoice = Pick<Prompt, "model" | "effort">

/** The model a chat's next message goes to when the device names none. */
async function currentChoice(chat: Conversation): Promise<ModelChoice> {
  const chosen = getChoice(chat.id)
  const last = chat.turns.findLast(({ prompt }) => prompt)?.prompt
  const model = chosen?.model ?? last?.model
  if (!model) throw new Error("Choose a model first.")
  const effort = chosen?.model ? chosen.effort : last?.effort
  return { model, effort: resolveEffort(model, effort) }
}

/** Finds the model a device named. One that isn't there is never swapped. */
async function chooseModel(
  { instanceId, model: slug, options }: ModelSelection,
  chat?: Conversation
): Promise<ModelChoice> {
  const agent = toAgent(instanceId)
  const isWanted = (model: ChatModel) =>
    model.agent === agent && model.cliId === slug
  const own = chat?.turns.findLast(({ model }) => isWanted(model))?.model
  let model = (await readModels()).find(isWanted) ?? own
  if (!model) {
    // Its CLI may have been installed or signed in to since.
    await refreshProviders()
    model = (await readModels()).find(isWanted)
  }
  if (!model) throw new Error("That model isn’t available. Choose another.")
  const effort = options?.find(({ id }) => id === EFFORT_OPTION)?.value
  return {
    model,
    effort: resolveEffort(
      model,
      typeof effort === "string" ? effort : undefined
    ),
  }
}

async function respond({
  threadId,
  requestId,
  decision,
  answers,
}: CommandOf<"runtime-request.respond">): Promise<void> {
  const chat = await readChat(threadId)
  const request = remoteRequests(chat).find(({ id }) => id === requestId)
  if (!request) throw new Error("This was answered already.")
  answer(threadId, requestId, toAnswer(request, decision, answers ?? {}))
}

function toAnswer(
  request: RemoteRequest,
  decision: CommandOf<"runtime-request.respond">["decision"],
  answers: Record<string, unknown>
): SessionAnswer {
  if (request.type === "question") {
    return {
      type: "answers",
      answers: Object.fromEntries(
        request.questions.map(({ id }, position) => [
          id,
          toWords(answers[questionId(id, position)]),
        ])
      ),
    }
  }
  if (!decision) throw new Error("Allow it or deny it.")
  if (decision === "decline" || decision === "cancel") return { type: "deny" }
  // Never more than the agent's own CLI offers.
  return decision === "accept" || !request.canAlwaysAllow
    ? { type: "allow" }
    : { type: "alwaysAllow" }
}

function toWords(answer: unknown): string[] {
  return (Array.isArray(answer) ? answer : [answer]).flatMap((word) =>
    typeof word === "string" && word.trim() ? [word] : []
  )
}
