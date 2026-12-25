import { folderName } from "@/lib/chat/workspaces"
import { workFolder } from "@/lib/worktrees/workspace"
import type { ChatSummary } from "@/models/chat"
import type { Worktree, WorktreeStatus } from "@/models/worktree"

/** What a worktree is called: its folder, whatever branch it's on. */
export function worktreeName({ path }: Pick<Worktree, "path">): string {
  return folderName(path)
}

/** What is checked out in it: a branch, or the commit it stands on. */
export function checkedOut({
  branch,
  head,
}: Pick<Worktree, "branch" | "head">): string {
  return branch ?? `Commit ${head.slice(0, 7)}`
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
