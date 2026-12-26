import { folderName } from "@/lib/chat/workspaces"
import { workFolder } from "@/lib/worktrees/workspace"
import type { ChatSummary, Workspace } from "@/models/chat"
import type { Worktree, WorktreeStatus } from "@/models/worktree"

/** What a worktree is called: its folder, whatever branch it's on. */
export function worktreeName({ path }: Pick<Worktree, "path">): string {
  return folderName(path)
}

/** Whether it can go. A project's own checkout and the repository's stay. */
export function isRemovable({
  isMain,
  isCurrent,
}: Pick<Worktree, "isMain" | "isCurrent">): boolean {
  return !isMain && !isCurrent
}

/** What is checked out in it: a branch, or the commit it stands on. */
export function checkedOut({
  branch,
  head,
}: Pick<Worktree, "branch" | "head">): string {
  return branch ?? `Commit ${head.slice(0, 7)}`
}

/** The worktree a chat's place is, unless it isn't made yet or was removed. */
export function findUsed(
  worktrees: readonly Worktree[],
  place: Workspace
): Worktree | undefined {
  return worktrees.find((worktree) =>
    place.kind === "worktree"
      ? worktree.folder === place.path
      : place.kind === "checkout" && worktree.isCurrent
  )
}

/** What the place of a chat is called. */
export function workspaceName(place: Workspace): string {
  if (place.kind === "checkout") return "Main checkout"
  return place.kind === "new" ? "New worktree" : folderName(place.path)
}

/** The project's own checkout first, then the latest worked on. */
export function sortWorktrees(worktrees: readonly Worktree[]): Worktree[] {
  return [...worktrees].sort(
    (a, b) =>
      Number(b.isMain) - Number(a.isMain) ||
      Number(a.isMissing) - Number(b.isMissing) ||
      (b.committedAt ?? 0) - (a.committedAt ?? 0)
  )
}

/**
 * Keeps what can be removed from each place, and the places with any. Folders
 * of one repository list the same worktrees, so each goes with the first.
 */
export function listRemovable<T extends { worktrees: readonly Worktree[] }>(
  places: readonly T[]
): (T & { worktrees: Worktree[] })[] {
  const seen = new Set<string>()
  return places.flatMap((place) => {
    const worktrees = sortWorktrees(place.worktrees).filter((worktree) => {
      if (!isRemovable(worktree) || seen.has(worktree.path)) return false
      seen.add(worktree.path)
      return true
    })
    return worktrees.length ? [{ ...place, worktrees }] : []
  })
}

/** The other worktree a branch is checked out in. Git allows only one. */
export function findHolder(
  worktrees: readonly Worktree[],
  branch: string,
  folder: string | undefined
): Worktree | undefined {
  return worktrees.find(
    (worktree) => worktree.branch === branch && worktree.folder !== folder
  )
}

/** Whether a folder is another one, or somewhere in it. */
export function isInside(
  folder: string | null | undefined,
  root: string
): boolean {
  if (!folder?.startsWith(root)) return false
  const next = folder[root.length]
  return next === undefined || next === "/" || next === "\\"
}

/** Keeps the chats whose agent works in a folder. */
export function chatsIn<T extends Pick<ChatSummary, "folder" | "worktree">>(
  folder: string,
  chats: readonly T[]
): T[] {
  return chats.filter((chat) => workFolder(chat) === folder)
}

/** Says what a worktree holds that its base doesn't, like "2 commits". */
export function describeStatus({
  changed,
  commits,
}: Pick<WorktreeStatus, "changed" | "commits">): string[] {
  return [
    ...(changed ? [`${changed} uncommitted`] : []),
    ...(commits ? [`${commits} ${commits === 1 ? "commit" : "commits"}`] : []),
  ]
}
