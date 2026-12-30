import { findProject } from "@/lib/projects/projects"
import { runScript } from "@/lib/projects/scripts"
import { settingsFor } from "@/lib/projects/settings"
import { useProjectStore } from "@/lib/projects/store"
import { branchName } from "@/lib/worktrees/branch-name"
import { createWorktree, fetchWorktrees } from "@/lib/worktrees/commands"
import type { NewWorktree } from "@/models/chat"
import type { Worktree } from "@/models/worktree"

/**
 * Makes the worktree a new chat asked for and names it after the chat, or
 * returns nothing when git doesn't track the folder.
 */
export async function makeWorktree(
  folder: string,
  { base, branch, isLocal }: NewWorktree,
  title: string
): Promise<Worktree | undefined> {
  if (!(await fetchWorktrees(folder))) return undefined
  const { worktreeBranchPrefix } = settingsFor(folder)
  return createWorktree({
    folder,
    name: branch ? undefined : branchName(title, ""),
    base,
    branch: branch || branchName(title, worktreeBranchPrefix),
    isUnique: !branch,
    fromRemote: isLocal === undefined ? undefined : !isLocal,
  })
}

/**
 * Runs the project's scripts for new worktrees, one after the other. A script
 * that fails doesn't stop the chat: its agent is told, and can fix it.
 */
export async function setUpWorktree(
  folder: string,
  worktree: string
): Promise<string | undefined> {
  const project = findProject(useProjectStore.getState().projects, folder)
  const failed: string[] = []
  for (const script of project?.scripts ?? []) {
    if (!project || !script.runsInWorktrees || script.isPending) continue
    const result = await runScript({
      projectId: project.id,
      scriptId: script.id,
      projectFolder: folder,
      folder: worktree,
    }).catch(() => undefined)
    if (!result?.success) failed.push(`\`${script.command}\``)
  }
  return failed.length
    ? `[Setting up this worktree didn't finish: ${failed.join(", ")} failed. Run it again if you need it.]`
    : undefined
}
