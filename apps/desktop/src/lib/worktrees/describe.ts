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

/**
 * Picks the checkouts a short list shows: the main one, and `limit` others,
 * the latest worked on first. The one at `used` is always among them, and the
 * order doesn't depend on it, so choosing one doesn't move the rest.
 */
export function shortList(
  worktrees: readonly Worktree[],
  used: string | undefined,
  limit: number
): Worktree[] {
  const latest = worktrees
    .filter(({ isMain }) => !isMain)
    .sort(
      (a, b) =>
        Number(a.isMissing) - Number(b.isMissing) ||
        (b.committedAt ?? 0) - (a.committedAt ?? 0)
    )
  const isUsed = ({ folder }: Worktree) => folder === used
  const kept = new Set(
    [
      ...latest.filter(isUsed),
      ...latest.filter((worktree) => !isUsed(worktree)),
    ].slice(0, limit)
  )
  return [
    ...worktrees.filter(({ isMain }) => isMain),
    ...latest.filter((worktree) => kept.has(worktree)),
  ]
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
