import type { GitActions, GitStep } from "@/lib/git/actions"
import type { GitStatus } from "@/models/git"

/** Several git steps in one click, their texts written by the chat's model. */
export type QuickAction = {
  steps: Exclude<GitStep, "publish">[]
  label: string
  /** Asks first, because the branch is the default one. */
  needsApproval: boolean
}

/**
 * The steps left to get the work to its host, when there is more than one:
 * from uncommitted files or unpushed commits to a pull request. A branch that
 * has one open, and the default branch, stop at the push.
 */
export function planQuickAction(
  { files, branch, defaultBranch, operation, behind }: GitStatus,
  { commit, push, pullRequest, noun }: GitActions
): QuickAction | undefined {
  const isOnDefault = branch === defaultBranch
  // A push that would be refused, or a merge, is for the person to look at.
  if (operation !== null || behind > 0 || !branch) return undefined
  // Without knowing the default branch it can't ask before pushing to it.
  if (defaultBranch === null) return undefined
  if (files.length > 0) {
    if (!commit.isEnabled || !push.canFollowCommit) return undefined
    const opensPullRequest =
      !isOnDefault && !pullRequest.openUrl && pullRequest.canFollowCommit
    return opensPullRequest
      ? {
          steps: ["commit", "push", "pullRequest"],
          label: `Commit, push and create ${noun}`,
          needsApproval: false,
        }
      : {
          steps: ["commit", "push"],
          label: "Commit and push",
          needsApproval: isOnDefault,
        }
  }
  if (
    !isOnDefault &&
    push.isEnabled &&
    pullRequest.isEnabled &&
    !pullRequest.openUrl
  ) {
    return {
      steps: ["push", "pullRequest"],
      label: `Push and create ${noun}`,
      needsApproval: false,
    }
  }
  return undefined
}
