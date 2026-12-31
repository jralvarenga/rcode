import { isWritten } from "@/lib/chat/drafts"
import { isLimited } from "@/lib/chat/limits"
import { isSnoozed } from "@/lib/chat/snooze"
import { toTitle, useChatStore } from "@/lib/chat/store"
import { isWatching } from "@/lib/chat/watches/state"
import {
  findProject,
  folderProject,
  workplaceName,
} from "@/lib/projects/projects"
import type {
  ChatSummary,
  ChatView,
  Conversation,
  Draft,
  ListedChat,
} from "@/models/chat"
import type { ListedProject, Project } from "@/models/project"

export function listOpenChat(chat: Conversation): ListedChat {
  const { id, title, updatedAt, folder, turns, requests } = chat
  const { isPinned, archivedAt, isUnread, branch, pullRequests, issues } = chat
  const { worktree, settledAt, unsettledAt, askedAt, delegation, limit } = chat
  const { snoozedUntil, sideOf, groupId } = chat
  const status = turns.at(-1)?.status
  return {
    id,
    title,
    updatedAt,
    folder,
    isPinned,
    archivedAt,
    isUnread,
    agent: turns.at(-1)?.model.agent,
    branch,
    pullRequests,
    issues,
    worktree,
    settledAt,
    unsettledAt,
    askedAt,
    snoozedUntil,
    delegation,
    sideOf,
    groupId,
    limit,
    status: status === "running" ? undefined : status,
    activity:
      requests.length ||
      chat.watches?.some(({ status }) => status === "approval")
        ? "waiting"
        : status === "running"
          ? "running"
          : isWatching(chat)
            ? "watching"
            : undefined,
  }
}

/** Every chat that was sent, open or only listed. */
export function listChats(): ListedChat[] {
  const { chats, saved } = useChatStore.getState()
  return [
    ...Object.values(chats).map(listOpenChat),
    ...Object.values(saved).filter(({ id }) => !chats[id]),
  ]
}

/** Lists what was written in a chat, when there is anything. */
export function listDraft(id: string, draft: Draft): ListedChat | undefined {
  if (!isWritten(draft)) return undefined
  return {
    id,
    title: toTitle(draft),
    updatedAt: new Date(draft.updatedAt),
    folder: draft.folder,
    hasDraft: true,
    isUnsent: true,
  }
}

type DraftListing = {
  /** Whether a chat was sent, open or only listed. */
  isSent: (id: string) => boolean
  /** The draft left out, the one being written in New chat. */
  hiddenId?: string
  /** The chat open now, whose draft keeps its place while it's written. */
  openId?: string
  /**
   * When each open draft was last left, by chat. It's read and written here,
   * so a draft only moves up once the person leaves it.
   */
  heldAt: Map<string, number>
}

/**
 * Lists the drafts for the sidebar. A sent chat's draft only says it has one,
 * and the open one keeps the time it had when it was opened, so typing changes
 * neither the order nor the list's key until the person leaves.
 */
export function listDrafts(
  drafts: Readonly<Record<string, Draft>>,
  { isSent, hiddenId, openId, heldAt }: DraftListing
): ListedChat[] {
  for (const id of heldAt.keys()) if (id !== openId) heldAt.delete(id)
  return Object.entries(drafts).flatMap(([id, draft]): ListedChat[] => {
    if (id === hiddenId || !isWritten(draft)) return []
    if (isSent(id)) {
      return [{ id, title: "", updatedAt: new Date(0), folder: undefined }]
    }
    if (id !== openId) return listed(listDraft(id, draft))
    const updatedAt = heldAt.get(id) ?? draft.updatedAt
    heldAt.set(id, updatedAt)
    return listed(listDraft(id, { ...draft, updatedAt }))
  })
}

/** A list of the chat, or an empty one when there's none. */
function listed(chat: ListedChat | undefined): ListedChat[] {
  return chat ? [chat] : []
}

/**
 * Sorts chats for the sidebar, the pinned and then the latest first: those of
 * each project under it, and the rest on their own. A chat that was never sent
 * is listed by its draft. Archived chats are only listed in their own view,
 * and settled ones apart from the rest, all together and by project. Tasks
 * agents handed out and side chats are apart too, since they show in their chat.
 */
export function groupChats(
  chats: readonly ListedChat[],
  drafts: readonly ListedChat[],
  saved: readonly Project[],
  view: ChatView = "active"
): {
  projects: ListedProject[]
  chats: ListedChat[]
  settled: ListedChat[]
  snoozed: ListedChat[]
  tasks: ListedChat[]
} {
  const drafted = new Set(drafts.map(({ id }) => id))
  const sent = new Set(chats.map(({ id }) => id))
  const tasks = groupTasks(chats)
  const viewed = chats.filter(
    ({ archivedAt }) => Boolean(archivedAt) === (view === "archived")
  )
  const listed = [
    ...viewed
      .filter((chat) => !isPartOfAnother(chat))
      .map((chat) => ({
        ...chat,
        activity: activityWith(chat, tasks.get(chat.id)),
        hasDraft: drafted.has(chat.id),
      })),
    ...drafts.filter(({ id }) => view === "active" && !sent.has(id)),
  ].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())

  const alone: ListedChat[] = []
  const settled: ListedChat[] = []
  const snoozed: ListedChat[] = []
  const groups = new Map<string, ListedProject>()
  for (const project of saved) {
    groups.set(project.id, {
      ...project,
      recentChats: [],
      settledChats: [],
      snoozedChats: [],
      isSaved: true,
    })
  }
  for (const chat of listed) {
    const { folder } = chat
    const isDone = view === "active" && isSettled(chat)
    const isAway = view === "active" && isSnoozed(chat)
    if (isDone) settled.push(chat)
    if (isAway) snoozed.push(chat)
    if (!folder) {
      if (!isDone && !isAway) alone.push(chat)
      continue
    }
    const { id } = findProject(saved, folder) ?? { id: folder }
    const group = groups.get(id) ?? {
      ...folderProject(folder),
      recentChats: [],
      settledChats: [],
      snoozedChats: [],
      isSaved: false,
    }
    groups.set(id, group)
    ;(isDone
      ? group.settledChats
      : isAway
        ? group.snoozedChats
        : group.recentChats
    ).push(chat)
  }
  return {
    projects: [...groups.values()]
      // An empty project is still there to start a chat in.
      .filter(({ recentChats }) => view === "active" || recentChats.length)
      .sort((a, b) => lastUsed(b) - lastUsed(a))
      .map((project) => ({
        ...project,
        recentChats: pinnedFirst(project.recentChats),
        settledChats: latestSettled(project.settledChats),
        snoozedChats: soonestBack(project.snoozedChats),
      })),
    chats: pinnedFirst(alone),
    settled: latestSettled(settled),
    snoozed: soonestBack(snoozed),
    tasks: viewed.filter(isPartOfAnother),
  }
}

/** The chats of every project and of none in one list, the pinned first. */
export function flattenChats({
  projects,
  chats,
}: {
  projects: readonly ListedProject[]
  chats: readonly ListedChat[]
}): ListedChat[] {
  return pinnedFirst(
    [...projects.flatMap(({ recentChats }) => recentChats), ...chats].toSorted(
      (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()
    )
  )
}

/**
 * Orders the sidebar's list: the pinned chats, then those with an agent at work
 * or waiting for an answer, then the rest, each the latest first.
 */
export function orderChats(chats: readonly ListedChat[]): ListedChat[] {
  const rank = (chat: ListedChat) => {
    if (chat.isPinned) return 0
    return isAtWork(chat) ? 1 : 2
  }
  return chats.toSorted((a, b) => rank(a) - rank(b))
}

/** Whether its agent works, or waits for the person to go on. */
function isAtWork({ activity }: ListedChat): boolean {
  return activity === "running" || activity === "waiting"
}

/**
 * Brings the chats at work of each project together in an ordered list, where
 * the first of them is, and says which project each is grouped under. The
 * pinned ones, those of no project and the ones `isApart` says are shown
 * somewhere else stay on their own.
 */
export function groupAtWork(
  chats: readonly ListedChat[],
  projects: readonly ListedProject[],
  isApart: (chat: ListedChat) => boolean = () => false
): { chats: ListedChat[]; groupOf: Map<string, ListedProject> } {
  const groupOf = new Map<string, ListedProject>()
  for (const project of projects) {
    for (const chat of project.recentChats) {
      if (!isAtWork(chat) || chat.isPinned || isApart(chat)) continue
      groupOf.set(chat.id, project)
    }
  }
  const placed = new Set<ListedProject>()
  const grouped = chats.flatMap((chat) => {
    const project = groupOf.get(chat.id)
    if (!project) return chat
    if (placed.has(project)) return []
    placed.add(project)
    return chats.filter(({ id }) => groupOf.get(id) === project)
  })
  return { chats: grouped, groupOf }
}

/**
 * Splits the chats put away into those that come back by themselves, snoozed
 * until a time or until the plan limit that stopped them resets, and the ones
 * settled as done. The next one to come back goes first.
 */
export function splitAway({
  settled,
  snoozed,
}: {
  settled: readonly ListedChat[]
  snoozed: readonly ListedChat[]
}): Record<"snoozed" | "settled", ListedChat[]> {
  // Snoozing until a limit resets settles the chat, so it's among the settled.
  const isUntilReset = ({ limit }: ListedChat) =>
    isLimited(limit) && Boolean(limit.isSnoozed)
  return {
    snoozed: [...snoozed, ...settled.filter(isUntilReset)].toSorted(
      (a, b) => comesBackAt(a) - comesBackAt(b)
    ),
    settled: settled.filter((chat) => !isUntilReset(chat)),
  }
}

function comesBackAt({ snoozedUntil, limit }: ListedChat): number {
  if (snoozedUntil) return snoozedUntil.getTime()
  return isLimited(limit) ? limit.resetsAt : Number.POSITIVE_INFINITY
}

/** Finds chats by every word of a search, in their title, place or branch. */
export function searchChats(
  chats: readonly ListedChat[],
  query: string,
  projects: readonly Project[]
): ListedChat[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return chats.filter(({ title, folder, branch }) => {
    const place = folder && workplaceName(projects, folder)
    const text = [title, place, branch].join(" ").toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

/** Whether a chat is a task or a side chat of another one, which lists it. */
export function isPartOfAnother(
  chat: Pick<ChatSummary, "delegation" | "sideOf">
): boolean {
  return Boolean(chat.delegation || chat.sideOf)
}

/** The tasks each chat's agent handed out and its side chats, by chat. */
function groupTasks(chats: readonly ListedChat[]): Map<string, ListedChat[]> {
  const tasks = new Map<string, ListedChat[]>()
  for (const chat of chats) {
    const parentId = chat.delegation?.parentId ?? chat.sideOf?.chatId
    if (!parentId || chat.archivedAt) continue
    tasks.set(parentId, [...(tasks.get(parentId) ?? []), chat])
  }
  return tasks
}

/**
 * What goes on in a chat, its tasks included. One of them can need the person
 * too, who finds it from there.
 */
function activityWith(
  { activity }: ListedChat,
  tasks: readonly ListedChat[] = []
): ListedChat["activity"] {
  if (tasks.some(({ activity }) => activity === "waiting")) return "waiting"
  if (activity) return activity
  return tasks.some(({ activity }) => activity) ? "running" : undefined
}

/** Its chats are sorted, so the first is the latest. */
function lastUsed(project: ListedProject): number {
  const { createdAt, recentChats, settledChats } = project
  return Math.max(
    createdAt,
    recentChats[0]?.updatedAt.getTime() ?? 0,
    settledChats[0]?.updatedAt.getTime() ?? 0
  )
}

/** Whether a chat is put away as done. One at work always shows. */
export function isSettled(
  chat: Pick<ListedChat, "settledAt" | "activity" | "archivedAt">
): boolean {
  return Boolean(chat.settledAt) && !chat.activity && !chat.archivedAt
}

function latestSettled(chats: readonly ListedChat[]): ListedChat[] {
  return chats.toSorted((a, b) => Number(b.settledAt) - Number(a.settledAt))
}

function soonestBack(chats: readonly ListedChat[]): ListedChat[] {
  return chats.toSorted(
    (a, b) => Number(a.snoozedUntil) - Number(b.snoozedUntil)
  )
}

/** The chats that work in some folders and aren't archived. */
export function listActive(
  chats: Record<string, ChatSummary>,
  folders: readonly string[]
): ChatSummary[] {
  return Object.values(chats).filter(
    ({ folder, archivedAt }) =>
      !archivedAt && folder !== undefined && folders.includes(folder)
  )
}

export function listArchived(chats: Record<string, ChatSummary>): ListedChat[] {
  return (
    Object.values(chats)
      // A task or side chat comes back, and goes, with its chat.
      .filter((chat) => chat.archivedAt && !isPartOfAnother(chat))
      .sort((a, b) => Number(b.archivedAt) - Number(a.archivedAt))
  )
}

/** The chat that most needs a look: one waiting for an answer, or working. */
export function findBusy(chats: readonly ListedChat[]): ListedChat | undefined {
  return (
    chats.find(({ activity }) => activity === "waiting") ??
    chats.find(({ activity }) => activity === "running")
  )
}

function pinnedFirst(chats: readonly ListedChat[]): ListedChat[] {
  return chats.toSorted(
    (a, b) => Number(b.isPinned ?? false) - Number(a.isPinned ?? false)
  )
}
