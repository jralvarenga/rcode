import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import {
  type BranchCommit,
  branchCommitSchema,
  type CommitContext,
  type CreatedPullRequest,
  commitContextSchema,
  createdPullRequestSchema,
  type GitHost,
  type GitStatus,
  gitStatusSchema,
  type Published,
  type PullRequestContext,
  publishedSchema,
  pullRequestContextSchema,
  type Visibility,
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

/** What a commit of these files would have, or `null` without changes. */
export function fetchCommitContext(
  folder: string,
  paths: string[]
): Promise<CommitContext | null> {
  return callDesktop(
    "checkout_commit_context",
    { folder, paths },
    commitContextSchema.nullable()
  )
}

/** What a pull request into `base`, or where the branch started, would have. */
export function fetchPullRequestContext(
  folder: string,
  base?: string
): Promise<PullRequestContext> {
  return callDesktop(
    "checkout_pull_request_context",
    { folder, base: base ?? null },
    pullRequestContextSchema
  )
}

/** Makes a repository on a host, adds it as the remote and pushes to it. */
export function publishRepository(args: {
  folder: string
  host: GitHost
  /** The instance, such as `gitlab.com`. */
  hostname: string
  /** `owner/name`. */
  repository: string
  visibility: Visibility
}): Promise<Published> {
  return callDesktop("publish_repository", args, publishedSchema)
}
