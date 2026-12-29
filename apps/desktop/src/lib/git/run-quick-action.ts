import { usePreferences } from "@/lib/chat/preferences"
import { showNewBranch } from "@/lib/chat/store"
import { fetchBranches } from "@/lib/chat/workspaces"
import { uniqueBranch } from "@/lib/git/actions"
import { isAgentWorking } from "@/lib/git/agent-working"
import {
  commitFiles,
  createBranchHere,
  createPullRequest,
  fetchGitStatus,
  fetchUpstream,
  pushBranch,
} from "@/lib/git/commands"
import type { GitTarget } from "@/lib/git/dialogs"
import { linkToChat } from "@/lib/git/link"
import { showGitProgress } from "@/lib/git/progress"
import type { QuickAction } from "@/lib/git/quick-action"
import { suggestCommitMessage, suggestPullRequest } from "@/lib/git/suggest"
import { branchName } from "@/lib/worktrees/branch-name"
import type { CreatedPullRequest } from "@/models/git"

export type QuickRun = {
  steps: QuickAction["steps"]
  /** The branch the person saw when they chose. */
  branch: string
  /** Commits on a new branch, named after the message. */
  startsBranch: boolean
}

export type QuickResult = {
  branch: string
  pullRequest?: CreatedPullRequest
  /** It's a fork, so the person confirms where the pull request opens. */
  needsDialog?: boolean
}

/** What was done before it failed, for the error's title. */
export class QuickActionError extends Error {
  readonly title: string

  constructor(title: string, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause })
    this.title = title
  }
}

/**
 * Commits, pushes and opens a pull request, as asked, with the texts written
 * by the chat's model. What was done before a step fails stays done.
 */
export async function runQuickAction(
  target: GitTarget,
  { steps, branch: seen, startsBranch }: QuickRun,
  noun: string
): Promise<QuickResult> {
  const { chatId, checkout } = target
  const say = (label: string) => showGitProgress(checkout, label)
  let title = steps[0] === "commit" ? "Couldn’t commit" : "Couldn’t push"
  let branch = seen
  try {
    if (steps.includes("commit")) {
      say("Writing the message…")
      const status = await fetchGitStatus(checkout)
      if (status?.branch !== seen) {
        throw new Error(`${seen} isn’t checked out anymore.`)
      }
      const paths = status.files.map(({ path }) => path)
      const message = await suggestCommitMessage(target, seen, paths)
      // Writing takes a moment, and an agent may have started since.
      if (isAgentWorking(checkout)) {
        throw new Error(
          "An agent started working in this checkout. Commit when it’s done."
        )
      }
      say("Committing…")
      if (startsBranch) {
        const { worktreeBranchPrefix } = usePreferences.getState()
        const branches = await fetchBranches(checkout)
        branch = uniqueBranch(
          branchName(message.split("\n")[0] ?? "", worktreeBranchPrefix),
          branches?.names ?? []
        )
        await createBranchHere(checkout, branch)
        showNewBranch(chatId, branch)
      }
      await commitFiles({
        folder: checkout,
        message,
        paths,
        expectedBranch: branch,
      })
      title = "Committed, but couldn’t push"
    }
    if (steps.includes("push")) {
      say("Pushing…")
      await pushBranch({ folder: checkout, expectedBranch: branch })
      title = `Pushed, but couldn’t open the ${noun}`
    }
    if (!steps.includes("pullRequest")) return { branch }
    say(`Writing the ${noun}…`)
    const status = await fetchGitStatus(checkout)
    if (status?.host === "github" && (await fetchUpstream(checkout))) {
      return { branch, needsDialog: true }
    }
    const text = await suggestPullRequest(target, branch)
    say(`Opening the ${noun}…`)
    const pullRequest = await createPullRequest({
      folder: checkout,
      expectedBranch: branch,
      ...text,
      draft: false,
      upstream: null,
    })
    linkToChat(chatId, pullRequest.url)
    return { branch, pullRequest }
  } catch (error) {
    throw new QuickActionError(title, error)
  } finally {
    showGitProgress(checkout, undefined)
  }
}
