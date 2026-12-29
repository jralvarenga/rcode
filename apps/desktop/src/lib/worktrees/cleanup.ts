import { isTauri } from "@tauri-apps/api/core"

import { changeChats } from "@/lib/chat/change-chats"
import { withDelegates } from "@/lib/chat/delegates"
import { isWritten } from "@/lib/chat/drafts"
import { isDueBack } from "@/lib/chat/limits"
import { isSettled, listChats } from "@/lib/chat/list"
import { endSession, useChatStore } from "@/lib/chat/store"
import { runningSubagents } from "@/lib/chat/subagents"
import { showError, showWarning } from "@/lib/errors"
import { useProjectStore } from "@/lib/projects/store"
import { fetchTerminals } from "@/lib/terminal/queries"
import { closeTerminal } from "@/lib/terminal/store"
import { isInRun } from "@/lib/workflows/store"
import { cleanWorktree, fetchWorktrees } from "@/lib/worktrees/commands"
import { isInside, isRemovable, worktreeName } from "@/lib/worktrees/describe"
import { workFolder } from "@/lib/worktrees/workspace"
import type { ListedChat } from "@/models/chat"
import type { Worktree } from "@/models/worktree"

interface Options {
  /** Only the worktrees of these chats, which settled just now. */
  ids?: readonly string[]
  /** Whether the person settled them, and so hears why one is kept. */
  isAsked?: boolean
}

/**
 * Deletes the worktrees of settled chats, following T3 Code's rules: never one
 * that something else uses or that holds work that isn't committed. Its branch
 * stays, and the chat's next message brings the worktree back from it.
 */
export async function cleanWorktrees({
  ids: chosen,
  isAsked = false,
}: Options = {}): Promise<void> {
  // Without every chat, one that needs a worktree could go unnoticed.
  if (!isTauri() || useChatStore.getState().historyError) return
  // The tasks its agent handed out are part of a chat.
  const ids = chosen && withDelegates(useChatStore.getState(), chosen)
  const wanted = new Map<string, Set<string>>()
  for (const chat of listWithTasks()) {
    const { id, folder, worktree } = chat
    if (!folder || !worktree || !isSettled(chat)) continue
    if (ids && !ids.includes(id)) continue
    wanted.set(folder, (wanted.get(folder) ?? new Set()).add(worktree))
  }
  for (const [folder, worktrees] of wanted) {
    // A project whose folder is gone or can't be read is left alone.
    const listed = await fetchWorktrees(folder).catch(() => null)
    for (const worktree of listed ?? []) {
      if (!worktrees.has(worktree.folder)) continue
      if (!isRemovable(worktree) || worktree.isMissing) continue
      await clean(folder, worktree, { ids, isAsked }).catch(
        (error: unknown) => {
          // The next look tries again, and nobody waits for that one.
          if (isAsked) showError(error, "Couldn’t delete the worktree")
        }
      )
    }
  }
}

async function clean(
  folder: string,
  worktree: Worktree,
  { ids, isAsked }: Options,
  force = false
): Promise<void> {
  if (!findOwners(worktree.path)) return
  if (await isInTerminal(worktree.path, ids ?? [])) return
  // Nothing may come between this look and the command: a chat that is
  // written in from here on waits for it, and then gets its worktree back.
  const owners = findOwners(worktree.path)
  if (!owners) return
  for (const { id } of owners) endSession(id)
  const branches = owners.flatMap(({ branch }) => branch ?? [])
  const { isRemoved, branch, changed } = await cleanWorktree(
    folder,
    worktree.folder,
    { branches: [...new Set(branches)], force }
  )
  if (isRemoved && branch) {
    // Without one, there would be nothing to bring it back from.
    const unnamed = owners.filter((owner) => !owner.branch)
    if (unnamed.length) {
      changeChats(
        unnamed.map(({ id }) => id),
        { branch }
      )
    }
  }
  if (!isRemoved && changed && isAsked) {
    const files = changed === 1 ? "1 file isn’t" : `${changed} files aren’t`
    showWarning(
      `Kept the worktree ${worktreeName(worktree)}`,
      `${files} committed, and would be lost with it.`,
      {
        id: `worktree-kept:${worktree.path}`,
        action: {
          label: "Delete anyway",
          onAction: () => {
            clean(folder, worktree, { ids, isAsked }, true).catch(
              (error: unknown) =>
                showError(error, "Couldn’t delete the worktree")
            )
          },
        },
      }
    )
  }
}

/**
 * Every chat, with side chats and the tasks agents handed out settled along with
 * their chat. Until a task ended and its answer was told, both are at work.
 */
function listWithTasks(): ListedChat[] {
  const chats = listChats()
  const parents = new Map(chats.map((chat) => [chat.id, chat]))
  const busy = new Set(
    chats.flatMap(({ id, activity, delegation, archivedAt }) =>
      delegation && !archivedAt && (activity || delegation.isPending)
        ? [id, delegation.parentId]
        : []
    )
  )
  return chats.map((chat) => {
    const { id, activity, delegation, sideOf } = chat
    const parentId = delegation?.parentId ?? sideOf?.chatId
    return {
      ...chat,
      settledAt: parentId ? parents.get(parentId)?.settledAt : chat.settledAt,
      activity: activity ?? (busy.has(id) ? "running" : undefined),
    }
  })
}

/**
 * The chats that worked in a worktree, or nothing while one of them, a draft
 * or a project still needs it.
 */
function findOwners(path: string): ListedChat[] | undefined {
  const { chats, drafts } = useChatStore.getState()
  const owners = listWithTasks().filter((chat) =>
    isInside(workFolder(chat), path)
  )
  const isNeeded = owners.some((chat) => {
    const { id, activity, archivedAt, isWatching, limit } = chat
    const opened = chats[id]
    return (
      !(isSettled(chat) || (archivedAt && !activity)) ||
      // It's coming back.
      chat.snoozedUntil !== undefined ||
      isWatching ||
      isDueBack(limit) ||
      isWritten(drafts[id]) ||
      // One can go on after the reply that started it.
      (opened !== undefined && runningSubagents(opened).length > 0)
    )
  })
  const isWanted = Object.values(drafts).some(
    (draft) =>
      isWritten(draft) &&
      (isInside(draft.folder, path) ||
        (draft.workspace?.kind === "worktree" &&
          isInside(draft.workspace.path, path)))
  )
  const isProject = useProjectStore
    .getState()
    .projects.some(({ folders }) =>
      folders.some((folder) => isInside(folder, path))
    )
  // A run that waits for an approval goes on in it.
  const isRunning = isInRun((folder) => isInside(folder, path))
  return isNeeded || isWanted || isProject || isRunning ? undefined : owners
}

/**
 * Whether a terminal is open in a worktree. The idle ones of chats that settled
 * just now are closed instead.
 */
async function isInTerminal(
  path: string,
  settled: readonly string[]
): Promise<boolean> {
  const listed = await fetchTerminals()
  const inside = listed.filter(({ folder }) => isInside(folder, path))
  const isIdle = inside.every(
    ({ kind, scope, command, servers }) =>
      kind === "own" &&
      scope !== null &&
      settled.includes(scope) &&
      !command &&
      !servers.length
  )
  if (!isIdle) return true
  for (const { id } of inside) closeTerminal(id)
  return false
}
