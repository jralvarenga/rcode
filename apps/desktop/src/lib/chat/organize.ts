import { closeBrowserTabs } from "@/lib/browser/engine"
import { closePlayer } from "@/lib/browser/player-store"
import { discardAttachment } from "@/lib/chat/attachments"
import { changeChats } from "@/lib/chat/change-chats"
import { dropCheckpoints } from "@/lib/chat/checkpoints"
import {
  delegatesOf,
  isOver,
  taskStatus,
  withDelegates,
} from "@/lib/chat/delegates"
import { addLink, hideLink } from "@/lib/chat/pull-request-links"
import { endSession, useChatStore } from "@/lib/chat/store"
import { fetchBranchAt } from "@/lib/chat/workspaces"
import { addIssue, removeIssue } from "@/lib/issues/links"
import { sideChatsOf } from "@/lib/side-chats/context"
import { closeScope } from "@/lib/terminal/store"
import { cleanWorktrees } from "@/lib/worktrees/cleanup"
import type { PullRequestLink, ReachedLimit } from "@/models/chat"

export function renameChat(id: string, title: string): void {
  const name = title.trim()
  if (name) changeChats([id], { title: name })
}

export function pinChat(id: string, isPinned: boolean): void {
  changeChats([id], { isPinned })
}

export function linkPullRequest(id: string, url: string): void {
  changeChats([id], { pullRequests: addLink(findLinks(id), url) })
}

export function unlinkPullRequest(id: string, url: string): void {
  changeChats([id], { pullRequests: hideLink(findLinks(id), url) })
}

function findLinks(id: string): PullRequestLink[] | undefined {
  const { chats, saved } = useChatStore.getState()
  return (chats[id] ?? saved[id])?.pullRequests
}

export function linkIssue(id: string, url: string): void {
  changeChats([id], { issues: addIssue(findIssues(id), url) })
}

export function unlinkIssue(id: string, url: string): void {
  changeChats([id], { issues: removeIssue(findIssues(id), url) })
}

/** The links of the issues a chat is about. */
export function findIssues(id: string): string[] | undefined {
  const { chats, saved } = useChatStore.getState()
  return (chats[id] ?? saved[id])?.issues
}

/** Notes that its latest reply was seen. */
export function markChatRead(id: string): void {
  changeChats([id], { isUnread: false })
}

/**
 * Finds the branch of chats from before it was kept, for their pull requests.
 * One that `hasMoved` to another project never worked on a branch there, so
 * whatever was checked out then isn't its own.
 */
export async function findMissingBranches(
  hasMoved: (chatId: string) => Promise<boolean>
): Promise<void> {
  for (const chat of Object.values(useChatStore.getState().saved)) {
    if (!chat.folder || chat.branch) continue
    const folder = chat.worktree ?? chat.folder
    const branch = await fetchBranchAt(folder, chat.updatedAt).catch(() => null)
    if (!branch || (await hasMoved(chat.id))) continue
    const { chats, saved } = useChatStore.getState()
    // An agent can have worked in it in the meantime.
    if (!(chats[chat.id] ?? saved[chat.id])?.branch) {
      changeChats([chat.id], { branch })
    }
  }
}

/** Takes chats off the list, and stops the agents that work in them. */
export function archiveChats(chats: readonly string[]): void {
  // Its side chats and the tasks its agent handed out are part of a chat.
  const ids = withDelegates(useChatStore.getState(), chats)
  for (const id of ids) endSession(id)
  // Out of sight, nothing should start by itself.
  changeChats(ids, {
    archivedAt: new Date(),
    isPinned: false,
    snoozedUntil: undefined,
    limit: undefined,
  })
}

export function unarchiveChat(id: string): void {
  const ids = withDelegates(useChatStore.getState(), [id])
  changeChats(ids, { archivedAt: undefined })
}

/**
 * Puts chats away as done, and deletes their worktrees. A new message in one
 * brings both back.
 */
export function settleChats(ids: readonly string[]): void {
  changeChats(ids, {
    settledAt: new Date(),
    isPinned: false,
    isUnread: false,
    snoozedUntil: undefined,
  })
  void cleanWorktrees({ ids, isAsked: true })
}

/**
 * Settles chats that are done on their own. Nobody looked at them, so a reply
 * nobody has seen stays unread, and they keep the place of their last activity
 * instead of going over what was settled since.
 */
export function putAwayChats(ids: readonly string[]): void {
  const { chats, saved } = useChatStore.getState()
  for (const id of ids) {
    const settledAt = (chats[id] ?? saved[id])?.updatedAt
    if (settledAt) changeChats([id], { settledAt, isPinned: false })
  }
  void cleanWorktrees({ ids })
}

/**
 * Puts chats away until a time, and brings them back then. Their agents go on
 * meanwhile, and a pinned one is still pinned when it's back. A settled one
 * isn't settled anymore, since it's coming back.
 */
export function snoozeChats(ids: readonly string[], until: Date): void {
  changeChats(ids, { snoozedUntil: until, settledAt: undefined })
}

/**
 * Brings snoozed chats back to the top of their sections. One that comes back
 * by itself is unread, so it's seen.
 */
export function wakeChats(ids: readonly string[], isAsked = false): void {
  changeChats(ids, {
    snoozedUntil: undefined,
    updatedAt: new Date(),
    ...(isAsked ? {} : { isUnread: true }),
  })
}

function findLimit(id: string): ReachedLimit | undefined {
  const { chats, saved } = useChatStore.getState()
  return (chats[id] ?? saved[id])?.limit
}

/** Changes what happens with a chat that a plan limit stopped. */
export function changeLimit(id: string, change: Partial<ReachedLimit>): void {
  const limit = findLimit(id)
  if (limit) changeChats([id], { limit: { ...limit, ...change } })
}

/** Puts a chat away until the plan limit that stopped it resets. */
export function snoozeChat(id: string): void {
  // Noted first, so settling it keeps the worktree it goes on in.
  changeLimit(id, { isSnoozed: true })
  settleChats([id])
}

/** Notes that a limit reset, and brings its chat back to be seen. */
export function endLimit(id: string): void {
  const limit = findLimit(id)
  if (!limit) return
  if (limit.isSnoozed) unsettleChat(id)
  changeChats([id], {
    isUnread: true,
    limit: { ...limit, isOver: true, resumes: false, isSnoozed: false },
  })
}

/** Brings a chat back by hand, so it doesn't settle on its own again. */
export function unsettleChat(id: string): void {
  changeChats([id], { settledAt: undefined, unsettledAt: new Date() })
  changeLimit(id, { isSnoozed: false })
}

/** Notes on the chat that waits for a task that it will never hear of it. */
function noteDeletedTask(id: string): void {
  const { chats, saved } = useChatStore.getState()
  const task = chats[id] ?? saved[id]
  if (!task?.delegation) return
  const { parentId, isPending, canceledAt } = task.delegation
  if (!isPending && !canceledAt && isOver(taskStatus(task))) return
  // One that was called off before goes with its record of that.
  const deletedAt = canceledAt ?? Date.now()
  useChatStore.setState(({ chats }) => {
    const parent = chats[parentId]
    if (!parent) return {}
    const noted = {
      ...parent,
      taskDeletedAt: Math.max(parent.taskDeletedAt ?? 0, deletedAt),
    }
    return { chats: { ...chats, [parentId]: noted } }
  })
}

/** Deletes a chat or a draft for good, along with its files. */
export function deleteChat(id: string): void {
  const state = useChatStore.getState()
  for (const { id: part } of [
    ...sideChatsOf(state, id),
    ...delegatesOf(state, id),
  ]) {
    deleteChat(part)
  }
  noteDeletedTask(id)
  endSession(id)
  closeScope(id)
  closeBrowserTabs(id)
  closePlayer(id)
  const { chats, saved, drafts } = useChatStore.getState()
  const deleted = chats[id] ?? saved[id]
  if (deleted) dropCheckpoints(deleted)
  const prompts = [
    ...(chats[id]?.turns.map(({ prompt }) => prompt) ?? []),
    ...(chats[id]?.queue ?? []),
    drafts[id],
  ]
  for (const attachment of prompts.flatMap((from) => from?.attachments ?? [])) {
    discardAttachment(attachment)
  }
  useChatStore.setState((state) => {
    const { [id]: _chat, ...chats } = state.chats
    const { [id]: _summary, ...saved } = state.saved
    const { [id]: _draft, ...drafts } = state.drafts
    const draftId = state.draftId === id ? crypto.randomUUID() : state.draftId
    return { chats, saved, drafts, draftId }
  })
}
