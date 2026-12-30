import { hostWords } from "@/lib/pull-requests/hosts"
import type { BranchCommit, FileStatus, GitStatus } from "@/models/git"

/** One of the buttons under Changes. */
export type GitStep = "commit" | "push" | "pullRequest" | "publish"

/** Whether a button can act now, and why not when it can't. */
export type StepState = { isEnabled: boolean; reason?: string }

export type GitActions = {
  commit: StepState
  /** `needsApproval` asks first, because the branch is the default one. */
  push: StepState & {
    needsApproval: boolean
    /** Whether it could push right after a commit. */
    canFollowCommit: boolean
  }
  /** `pushesFirst` says the branch goes up before the pull request is opened. */
  pullRequest: StepState & {
    pushesFirst: boolean
    /** Its commits are on the default branch, so a new one takes them. */
    needsBranch: boolean
    openUrl?: string
    /** Whether it could open right after a commit and a push. */
    canFollowCommit: boolean
  }
  /** Makes the repository on a host, for one without a remote. */
  publish: StepState
  /** The step to emphasize, the first that can act. */
  next: GitStep | undefined
  /** GitLab calls them merge requests. */
  noun: "PR" | "MR"
}

export interface GitActionsInput {
  status: GitStatus
  /** An agent works in this checkout, so its files can change any moment. */
  isAgentWorking: boolean
  /** The open pull request of the branch, when there is one. */
  openPullRequestUrl?: string
}

const off = (reason: string): StepState => ({ isEnabled: false, reason })
const on: StepState = { isEnabled: true }

/**
 * Works out what Commit, Push and Create PR can do for a checkout, and which
 * of them is the next step: uncommitted files, then unpushed commits, then a
 * pushed branch without a pull request. Without a remote, Publish comes after
 * the commit instead.
 */
export function planGitActions({
  status,
  isAgentWorking,
  openPullRequestUrl,
}: GitActionsInput): GitActions {
  const {
    branch,
    defaultBranch,
    head,
    files,
    operation,
    hasRemote,
    host,
    isPublished,
    ahead,
    behind,
  } = status
  const hasConflicts = files.some(({ status }) => status === "conflicted")
  const isRebasing = operation === "rebase"
  const isOnDefault = branch !== null && branch === defaultBranch
  const isDiverged = isPublished && behind > 0 && ahead > 0
  const diverged =
    "The remote has commits this checkout doesn’t. Pull them first."

  const commit: StepState =
    files.length === 0
      ? off("There’s nothing to commit.")
      : isAgentWorking
        ? off("An agent is working in this checkout. Commit when it’s done.")
        : isRebasing
          ? off("A rebase is in progress. Finish it first.")
          : hasConflicts
            ? off("Some files have conflicts. Resolve them first.")
            : branch === null
              ? off("This checkout isn’t on a branch.")
              : on

  const pushState: StepState =
    branch === null
      ? off("This checkout isn’t on a branch.")
      : head === null
        ? off("There are no commits yet.")
        : !hasRemote
          ? off("This repository has no remote to push to.")
          : isRebasing
            ? off("A rebase is in progress. Finish it first.")
            : isDiverged
              ? off(diverged)
              : ahead === 0
                ? off(
                    isPublished
                      ? "Everything is pushed."
                      : "There are no new commits to push."
                  )
                : on

  // Commits made on the default branch can still get a pull request, from a
  // branch that takes them along.
  const needsBranch =
    !openPullRequestUrl && isOnDefault && isPublished && ahead > 0
  const noun = hostWords(host ?? undefined).short
  const pullRequest: StepState = openPullRequestUrl
    ? on
    : branch === null
      ? off("This checkout isn’t on a branch.")
      : !hasRemote
        ? off("This repository has no remote.")
        : host === null
          ? off(
              "rcode opens pull requests on GitHub, GitLab, Bitbucket, Origin and Azure DevOps."
            )
          : isOnDefault && !needsBranch
            ? off(
                `${branch} is the default branch. Commit to a new branch first.`
              )
            : head === null || (!isPublished && ahead === 0)
              ? off("There are no commits for a pull request yet.")
              : isDiverged
                ? off(diverged)
                : needsBranch && isRebasing
                  ? off("A rebase is in progress. Finish it first.")
                  : needsBranch && isAgentWorking
                    ? off(
                        "An agent is working in this checkout. Make a branch when it’s done."
                      )
                    : on

  const publish: StepState = hasRemote
    ? off("This repository has a remote already.")
    : branch === null
      ? off("This checkout isn’t on a branch.")
      : isRebasing
        ? off("A rebase is in progress. Finish it first.")
        : on

  const next: GitStep | undefined =
    files.length > 0 && commit.isEnabled
      ? "commit"
      : pushState.isEnabled
        ? "push"
        : pullRequest.isEnabled && !openPullRequestUrl
          ? "pullRequest"
          : publish.isEnabled
            ? "publish"
            : undefined

  return {
    commit,
    push: {
      ...pushState,
      needsApproval: isOnDefault,
      canFollowCommit: hasRemote && branch !== null,
    },
    pullRequest: {
      ...pullRequest,
      pushesFirst: !openPullRequestUrl && (!isPublished || ahead > 0),
      needsBranch,
      openUrl: openPullRequestUrl,
      canFollowCommit: hasRemote && host !== null && branch !== null,
    },
    publish,
    next,
    noun,
  }
}

export type PullRequestText = { title: string; body: string }

/**
 * A pull request's first title and description: one commit's own subject and
 * body, or for several, the chat's title and their subjects, oldest first.
 * `commits` comes newest first, as git lists them.
 */
export function pullRequestText(
  commits: readonly BranchCommit[],
  chatTitle: string
): PullRequestText {
  const [only] = commits
  if (commits.length === 1 && only) {
    return { title: only.subject, body: only.body }
  }
  const oldestFirst = [...commits].reverse()
  return {
    title: chatTitle.trim() || oldestFirst[0]?.subject || "",
    body: oldestFirst.map(({ subject }) => `- ${subject}`).join("\n"),
  }
}

/** `name`, or `name-2`, `name-3`… when a branch has it already. */
export function uniqueBranch(name: string, taken: readonly string[]): string {
  const names = new Set(taken)
  if (!names.has(name)) return name
  let count = 2
  while (names.has(`${name}-${count}`)) count += 1
  return `${name}-${count}`
}

const statusWords: Record<FileStatus, { letter: string; label: string }> = {
  added: { letter: "A", label: "Added" },
  modified: { letter: "M", label: "Modified" },
  deleted: { letter: "D", label: "Deleted" },
  renamed: { letter: "R", label: "Renamed" },
  copied: { letter: "C", label: "Copied" },
  typeChanged: { letter: "T", label: "Type changed" },
  untracked: { letter: "U", label: "New" },
  conflicted: { letter: "!", label: "Conflicted" },
}

/** A file status's letter, as git shows it, and its name. */
export function describeFileStatus(status: FileStatus): {
  letter: string
  label: string
} {
  return statusWords[status]
}

/** Says how many files aren't committed, or `undefined` for none. */
export function describeUncommitted(count: number): string | undefined {
  if (count === 0) return undefined
  return count === 1
    ? "1 file isn’t committed and won’t be in it."
    : `${count} files aren’t committed and won’t be in it.`
}
