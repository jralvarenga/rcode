import { isWritten } from "@/lib/chat/drafts"
import { toTitle } from "@/lib/chat/store"
import { isWatching } from "@/lib/chat/watches/state"
import { findProject, folderProject } from "@/lib/projects/projects"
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
  const { isPinned, archivedAt, isUnread, branch, pullRequests } = chat
  const status = turns.at(-1)?.status
  return {
    id,
    title,
    updatedAt,
    folder,
    isPinned,
    archivedAt,
    isUnread,
    branch,
    pullRequests,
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

/**
 * Sorts chats for the sidebar, the pinned and then the latest first: those of
 * each project under it, and the rest on their own. A chat that was never sent
 * is listed by its draft. Archived chats are only listed in their own view.
 */
export function groupChats(
  chats: readonly ListedChat[],
  drafts: readonly ListedChat[],
  saved: readonly Project[],
  view: ChatView = "active"
): { projects: ListedProject[]; chats: ListedChat[] } {
  const drafted = new Set(drafts.map(({ id }) => id))
  const sent = new Set(chats.map(({ id }) => id))
  const listed = [
    ...chats
      .filter(({ archivedAt }) => Boolean(archivedAt) === (view === "archived"))
      .map((chat) => ({ ...chat, hasDraft: drafted.has(chat.id) })),
    ...drafts.filter(({ id }) => view === "active" && !sent.has(id)),
  ].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())

  const alone: ListedChat[] = []
  const groups = new Map<string, ListedProject>()
  for (const project of saved) {
    groups.set(project.id, { ...project, recentChats: [], isSaved: true })
  }
  for (const chat of listed) {
    const { folder } = chat
    if (!folder) {
      alone.push(chat)
      continue
    }
    const { id } = findProject(saved, folder) ?? { id: folder }
    const group = groups.get(id)
    if (group) group.recentChats.push(chat)
    else {
      const project = folderProject(folder)
      groups.set(id, { ...project, recentChats: [chat], isSaved: false })
    }
  }
  return {
    projects: [...groups.values()]
      // An empty project is still there to start a chat in.
      .filter(({ recentChats }) => view === "active" || recentChats.length)
      .sort((a, b) => lastUsed(b) - lastUsed(a))
      .map((project) => ({
        ...project,
        recentChats: pinnedFirst(project.recentChats),
      })),
    chats: pinnedFirst(alone),
  }
}

/** Its chats are sorted, so the first is the latest. */
function lastUsed({ createdAt, recentChats }: ListedProject): number {
  return Math.max(createdAt, recentChats[0]?.updatedAt.getTime() ?? 0)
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
  return Object.values(chats)
    .filter(({ archivedAt }) => archivedAt)
    .sort((a, b) => Number(b.archivedAt) - Number(a.archivedAt))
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
