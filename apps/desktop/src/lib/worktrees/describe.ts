import { workFolder } from "@/lib/worktrees/workspace"
import type { ChatSummary } from "@/models/chat"
import type { Worktree, WorktreeStatus } from "@/models/worktree"

/** What a worktree is called: its branch, or the commit it stands on. */
export function worktreeName({
  branch,
  head,
}: Pick<Worktree, "branch" | "head">): string {
  return branch ?? `Commit ${head.slice(0, 7)}`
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
