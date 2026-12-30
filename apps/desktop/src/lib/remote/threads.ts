import { folderName } from "@/lib/chat/workspaces"
import { isWriting } from "@/lib/chat/written"
import { summarizeLineComments } from "@/lib/line-comments/format"
import { findProject } from "@/lib/projects/projects"
import {
  iso,
  NO_PROJECT_ID,
  named,
  toDriver,
  toRunId,
  toRuntimeMode,
  toSelection,
} from "@/lib/remote/names"
import { hasActionablePlan } from "@/lib/remote/plans"
import type {
  Access,
  ChatModel,
  ChatSummary,
  Conversation,
} from "@/models/chat"
import type { ChatGroup } from "@/models/chat-group"
import type { Project } from "@/models/project"
import type { ChatHead } from "@/models/remote"
import type { SecretRequest } from "@/models/secret"

const PREVIEW_LENGTH = 280

/** What a chat's next message goes out with. */
export type Choice = {
  model: Pick<ChatModel, "agent" | "cliId">
  effort?: string
  access: Access
}

/** What decides how chats look from another device, besides the chats. */
export type RemoteContext = {
  projects: readonly Project[]
  home: string
  /** The ends of the chats that weren't opened, by chat. */
  heads: ReadonlyMap<string, ChatHead & { choice?: Choice }>
  /** What was chosen on a device for a chat's next message. */
  choices: ReadonlyMap<string, Partial<Choice>>
  /** What new chats start with. */
  fallback: Choice
  /** The sidebar's groups, by id. */
  groups?: ReadonlyMap<string, ChatGroup>
  /** The chats whose next message is a plan. */
  planning: ReadonlySet<string>
}

export type Row = Record<string, unknown> & { id: string }

/** The projects apps list, with one for the chats that have none. */
export function toProjects(
  chats: readonly ChatSummary[],
  { projects, home }: Pick<RemoteContext, "projects" | "home">
): Row[] {
  const loose = new Map<string, Date>()
  for (const { folder, updatedAt } of chats) {
    if (folder && !findProject(projects, folder)) loose.set(folder, updatedAt)
  }
  const row = (id: string, title: string, root: string, at: number) => ({
    id,
    title,
    workspaceRoot: root,
    defaultModelSelection: null,
    // The person's scripts can hold anything, and devices can't run them.
    scripts: [],
    createdAt: iso(at),
    updatedAt: iso(at),
  })
  return [
    ...projects.flatMap(({ id, name, folders: [root], createdAt }) =>
      root ? [row(id, named(name, folderName(root)), root, createdAt)] : []
    ),
    ...[...loose.keys()].map((folder) =>
      row(folder, named(folderName(folder), folder), folder, 0)
    ),
    row(NO_PROJECT_ID, "No project", named(home, "/"), 0),
  ]
}

/** What a chat's next message goes out with, however much of it was read. */
export function chatChoice(
  chat: ChatSummary | Conversation,
  { heads, choices, fallback }: RemoteContext
): Choice {
  const last =
    "turns" in chat ? chat.turns.findLast(({ prompt }) => prompt) : undefined
  const own = last?.prompt ?? heads.get(chat.id)?.choice ?? fallback
  const { model, effort, access } = own
  return { model, effort, access, ...choices.get(chat.id) }
}

/** The part of a chat that apps keep apart from its messages. */
export function toThread(
  chat: ChatSummary | Conversation,
  context: RemoteContext
): Row {
  const { id, folder, worktree, delegation, sideOf, updatedAt } = chat
  const parentId = delegation?.parentId ?? sideOf?.chatId
  const { model, effort, access } = chatChoice(chat, context)
  const project = findProject(context.projects, folder)
  const createdAt =
    ("turns" in chat && chat.turns[0]?.startedAt) ||
    context.heads.get(id)?.createdAt ||
    updatedAt
  // A project's other folders are places to work in, like its worktrees.
  const elsewhere =
    folder && project && project.folders[0] !== folder ? folder : null
  return {
    createdBy: delegation ? "agent" : "user",
    creationSource: "web",
    id,
    projectId: project?.id ?? folder ?? NO_PROJECT_ID,
    title: named(chat.title, "New chat"),
    providerInstanceId: toDriver(model.agent),
    modelSelection: toSelection(model, effort),
    runtimeMode: toRuntimeMode(access),
    interactionMode: context.planning.has(id) ? "plan" : "default",
    branch: chat.branch?.trim() || null,
    worktreePath: worktree ?? elsewhere,
    activeProviderThreadId: null,
    lineage: {
      rootThreadId: parentId ?? id,
      parentThreadId: parentId ?? null,
      relationshipToParent: delegation ? "subagent" : sideOf ? "fork" : null,
      // Apps list it in its chat, not with the rest.
      ...(sideOf ? { sideChat: true } : {}),
    },
    forkedFrom: null,
    createdAt: iso(createdAt),
    updatedAt: iso(updatedAt),
    archivedAt: chat.archivedAt ? iso(chat.archivedAt) : null,
    // Apps would settle chats by rules of their own unless they're told.
    settledOverride: chat.settledAt ? "settled" : "active",
    settledAt: chat.settledAt ? iso(chat.settledAt) : null,
    snoozedUntil: chat.snoozedUntil ? iso(chat.snoozedUntil) : null,
    snoozedAt: null,
    pinnedAt: chat.isPinned ? iso(updatedAt) : null,
    group: toGroup(chat.groupId, context),
    lastVisitedAt: iso(visitedAt(chat, context)),
    deletedAt: null,
  }
}

/** A chat's group as T3 Code's apps read it, with its color as an icon's. */
function toGroup(
  groupId: string | undefined,
  { groups }: RemoteContext
): Row | null {
  const group = groupId ? groups?.get(groupId) : undefined
  if (!group) return null
  const { id, name, color } = group
  return {
    id,
    name,
    ...(color ? { icon: { kind: "lucide", name: "layers", color } } : {}),
  }
}

/** Apps call a chat unread when its last reply ended after its last visit. */
function visitedAt(
  chat: ChatSummary | Conversation,
  { heads }: RemoteContext
): number {
  const ended =
    ("turns" in chat
      ? chat.turns.at(-1)?.endedAt
      : heads.get(chat.id)?.endedAt) ?? chat.updatedAt.getTime()
  return chat.isUnread ? ended - 1 : Math.max(ended, chat.updatedAt.getTime())
}

/** A chat as apps list it. */
export function toThreadRow(
  chat: ChatSummary | Conversation,
  context: RemoteContext
): Row {
  return {
    ...toThread(chat, context),
    ...("turns" in chat
      ? openState(chat)
      : savedState(chat, context.heads.get(chat.id))),
    latestUserMessageAt: chat.askedAt ? iso(chat.askedAt) : null,
    // Only a chat that was read says, which is the one a device has open.
    hasActionableProposedPlan: "turns" in chat && hasActionablePlan(chat.turns),
  }
}

type Asked = Conversation["requests"][number]
export type RemoteRequest = Exclude<Asked, { type: "secret" }>

/** The permissions and questions a device answers through the chat. */
export function remoteRequests({
  requests,
}: Pick<Conversation, "requests">): RemoteRequest[] {
  return requests.filter((request) => request.type !== "secret")
}

/** The secret cards, which apps show as turn items of their own. */
export function remoteSecrets({
  requests,
}: Pick<Conversation, "requests">): SecretRequest[] {
  return requests.filter((request) => request.type === "secret")
}

/** The id of a secret card's item, which apps answer it by. */
export function secretItemId(requestId: string): string {
  return `request:${requestId}`
}

/** How the reply that is being written stands. */
export function runStatus(
  chat: Pick<Conversation, "requests" | "preparing">
): string {
  if (chat.requests.length) return "waiting"
  return chat.preparing ? "starting" : "running"
}

function openState(chat: Conversation): Record<string, unknown> {
  const turn = chat.turns.at(-1)
  const isRunning = turn?.status === "running"
  const [request] = remoteRequests(chat)
  const count = chat.turns.reduce((sum, { parts }) => sum + parts.length, 0)
  return {
    latestRunId: turn ? toRunId(turn.id) : null,
    activeRunId: isRunning ? toRunId(turn.id) : null,
    status: isRunning ? runStatus(chat) : (turn?.status ?? "idle"),
    ...runTimes(turn?.startedAt, turn?.endedAt),
    pendingRuntimeRequest:
      request && turn
        ? {
            id: request.id,
            kind: requestKind(request),
            createdAt: iso(turn.startedAt),
          }
        : null,
    latestVisibleMessage: latestMessage(chat),
    ...(turn?.error && { lastError: clip(turn.error) }),
    itemCount: count,
    visibleItemCount: count,
  }
}

function savedState(
  chat: ChatSummary,
  head: ChatHead | undefined
): Record<string, unknown> {
  const status = listStatus(chat)
  return {
    latestRunId: head?.turnId ? toRunId(head.turnId) : null,
    activeRunId: null,
    status: head?.turnId ? status : "idle",
    ...runTimes(
      head?.startedAt,
      head?.endedAt ?? (head?.turnId ? chat.updatedAt.getTime() : null)
    ),
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    itemCount: head?.turnId ? 1 : 0,
    visibleItemCount: head?.turnId ? 1 : 0,
  }
}

/** One that was cut off by a quit is still saved as running. */
function listStatus({ status }: ChatSummary): string {
  const known: string | undefined = status
  if (!known) return "idle"
  return known === "running" ? "interrupted" : known
}

function runTimes(
  startedAt: number | null | undefined,
  endedAt: number | null | undefined
): Record<string, string | null> {
  const started = startedAt ? iso(startedAt) : null
  return {
    latestRunRequestedAt: started,
    latestRunStartedAt: started,
    latestRunCompletedAt: endedAt ? iso(endedAt) : null,
  }
}

function latestMessage(chat: Conversation): Record<string, unknown> | null {
  const turn = chat.turns.at(-1)
  if (!turn) return null
  const part = turn.parts.findLast(isWriting)
  if (part?.text.trim()) {
    return {
      id: messageId(turn.id, part.id),
      role: "assistant",
      text: clip(part.text),
      updatedAt: iso(part.endedAt ?? part.startedAt),
    }
  }
  if (!turn.prompt) return null
  return {
    id: turn.prompt.id,
    role: "user",
    text: clip(
      [turn.prompt.text, summarizeLineComments(turn.prompt.lineComments)]
        .filter(Boolean)
        .join("\n\n")
    ),
    updatedAt: iso(turn.startedAt),
  }
}

export function messageId(turnId: string, partId: string): string {
  return `message:${turnId}:${partId}`
}

const requestKinds: Record<string, string> = {
  command: "command",
  edit: "file-change",
  read: "file-read",
}

export function requestKind(request: RemoteRequest): string {
  if (request.type === "question") return "user_input"
  return requestKinds[request.kind] ?? "permission"
}

function clip(text: string): string {
  return text.trim().slice(0, PREVIEW_LENGTH)
}

/** Whether an app lists a chat, or keeps it in the archive. */
export function placeOfThread(
  chat: Pick<ChatSummary, "archivedAt">
): "active" | "archive" {
  return chat.archivedAt ? "archive" : "active"
}
