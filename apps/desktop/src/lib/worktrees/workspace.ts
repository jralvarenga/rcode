import type { ChatSummary, NewWorktree, Workspace } from "@/models/chat"
import type { Worktree } from "@/models/worktree"

/** The folder a chat's agent works in: its worktree, or the project's own. */
export function workFolder(
  chat: Pick<ChatSummary, "folder" | "worktree">
): string | undefined {
  return chat.worktree ?? chat.folder
}

/** Which checkout a new chat uses: the one chosen, or the one in Settings. */
export function draftWorkspace(
  folder: string | undefined,
  chosen: Workspace | undefined,
  newChatsIn: "checkout" | "worktree"
): Workspace {
  if (!folder) return { kind: "checkout" }
  if (chosen) return chosen
  return { kind: newChatsIn === "worktree" ? "new" : "checkout" }
}

/** What a chat keeps about the checkout it starts in. */
export function placeOf(workspace: Workspace | undefined): {
  worktree?: string
  branch?: string
  newWorktree?: NewWorktree
  newBranch?: boolean
} {
  if (!workspace) return {}
  if (workspace.kind === "new") {
    const { base, branch, isLocal } = workspace
    return { newWorktree: { base, branch, isLocal } }
  }
  // A new chat gets a branch of its own unless the person chose one.
  const newBranch = workspace.keepsBranch ? undefined : true
  return workspace.kind === "worktree"
    ? { worktree: workspace.path, branch: workspace.branch, newBranch }
    : { newBranch }
}

/**
 * The place of a worktree, as a chat keeps it. With `keepsBranch`, a new chat
 * works on the branch that is there instead of a new one.
 */
export function toWorkspace(
  worktree: Worktree,
  keepsBranch?: boolean
): Workspace {
  if (worktree.isCurrent) return { kind: "checkout", keepsBranch }
  const branch = worktree.branch ?? undefined
  return { kind: "worktree", path: worktree.folder, branch, keepsBranch }
}
