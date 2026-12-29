import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import {
  type BranchCommit,
  branchCommitSchema,
  type CreatedPullRequest,
  createdPullRequestSchema,
  type GitStatus,
  gitStatusSchema,
} from "@/models/git"

/** Reads how a checkout stands, or `null` outside a git repository. */
export function fetchGitStatus(folder: string): Promise<GitStatus | null> {
  return callDesktop("git_status", { folder }, gitStatusSchema.nullable())
}

/** Commits exactly these files, relative to the repository's root. */
export function commitFiles(args: {
  folder: string
  message: string
  paths: string[]
  expectedBranch: string
}): Promise<void> {
  return callDesktop("git_commit", args, z.object({ sha: z.string() })).then(
    () => undefined
  )
}

/** Pushes the branch to the branch with its own name on its remote. */
export function pushBranch(args: {
  folder: string
  expectedBranch: string
}): Promise<void> {
  return callDesktop(
    "git_push",
    args,
    z.object({ remote: z.string(), branch: z.string() })
  ).then(() => undefined)
}

/** Opens a pull request for the pushed branch, or finds the open one. */
export function createPullRequest(args: {
  folder: string
  title: string
  body: string
  base: string
  draft: boolean
  expectedBranch: string
  /** The repository a fork's opens on, once the person saw it. */
  upstream: string | null
}): Promise<CreatedPullRequest> {
  return callDesktop("create_pull_request", args, createdPullRequestSchema)
}

/** The repository a GitHub fork's pull request opens on, or `null`. */
export function fetchUpstream(folder: string): Promise<string | null> {
  return callDesktop("pull_request_upstream", { folder }, z.string().nullable())
}

/** Makes a branch from what is checked out and switches to it. */
export function createBranchHere(folder: string, name: string): Promise<void> {
  return callDesktop("create_branch_here", { folder, name }, z.null()).then(
    () => undefined
  )
}

/** The branch's commits that `base` doesn't have, newest first. */
export function fetchBranchCommits(
  folder: string,
  base: string
): Promise<BranchCommit[]> {
  return callDesktop(
    "branch_commits",
    { folder, base },
    z.array(branchCommitSchema)
  )
}
