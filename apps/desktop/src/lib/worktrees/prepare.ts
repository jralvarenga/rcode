import { usePreferences } from "@/lib/chat/preferences"
import { fetchBranches, switchBranch } from "@/lib/chat/workspaces"
import { findProject } from "@/lib/projects/projects"
import { runScript } from "@/lib/projects/scripts"
import { useProjectStore } from "@/lib/projects/store"
import { branchName } from "@/lib/worktrees/branch-name"
import {
  createWorktree,
  fetchWorktrees,
  refreshWorktrees,
} from "@/lib/worktrees/commands"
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
  const { worktreeBranchPrefix } = usePreferences.getState()
  return createWorktree({
    folder,
    name: branch ? undefined : branchName(title, ""),
    base,
    branch: branch || branchName(title, worktreeBranchPrefix),
    isUnique: !branch,
    fromRemote: isLocal ? false : undefined,
  })
}

/**
 * Starts a branch named after a new chat where it works, from what is there,
 * and returns its name, or nothing when git doesn't track the folder.
 */
export async function startBranch(
  folder: string,
  title: string
): Promise<string | undefined> {
  const branches = await fetchBranches(folder)
  if (!branches) return undefined
  const { worktreeBranchPrefix } = usePreferences.getState()
  const wanted = branchName(title, worktreeBranchPrefix)
  let name = wanted
  for (let count = 2; branches.names.includes(name); count += 1) {
    name = `${wanted}-${count}`
  }
  await switchBranch(folder, name, true)
  refreshWorktrees()
  return name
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
    if (!project || !script.runsInWorktrees) continue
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
