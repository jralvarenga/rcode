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
} {
  if (!workspace) return {}
  if (workspace.kind === "new") {
    const { base, branch, isLocal } = workspace
    return { newWorktree: { base, branch, isLocal } }
  }
  // It works on what is checked out there: only the person changes that.
  return workspace.kind === "worktree"
    ? { worktree: workspace.path, branch: workspace.branch }
    : {}
}

/** The place of a worktree, as a chat keeps it. */
export function toWorkspace(worktree: Worktree): Workspace {
  if (worktree.isCurrent) return { kind: "checkout" }
  const branch = worktree.branch ?? undefined
  return { kind: "worktree", path: worktree.folder, branch }
}
