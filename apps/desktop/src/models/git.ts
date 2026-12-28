import { z } from "zod"

/** How one file differs from the last commit, both sides of the index taken together. */
export const fileStatusSchema = z.enum([
  "added",
  "modified",
  "deleted",
  "renamed",
  "copied",
  "typeChanged",
  "untracked",
  "conflicted",
])

export const changedFileSchema = z.object({
  /** Relative to the repository's root. */
  path: z.string(),
  /** What a renamed or copied file was called. */
  previousPath: z.string().nullable(),
  status: fileStatusSchema,
})

/** Where the code is hosted, from the remote the branch pushes to. */
export const gitHostSchema = z.enum(["github", "gitlab", "bitbucket", "origin"])

/** How a checkout stands, from `git_status`. */
export const gitStatusSchema = z.object({
  root: z.string(),
  /** `null` when it isn't on a branch. */
  branch: z.string().nullable(),
  defaultBranch: z.string().nullable(),
  /** `null` before the first commit. */
  head: z.string().nullable(),
  files: z.array(changedFileSchema),
  operation: z.enum(["merge", "rebase", "cherryPick", "revert"]).nullable(),
  /** The remote the branch pushes to. */
  remote: z.string().nullable(),
  hasRemote: z.boolean(),
  host: gitHostSchema.nullable(),
  /** Whether the remote has a branch with this name. */
  isPublished: z.boolean(),
  /** Commits that branch doesn't have, or, before it exists, that no branch of the remote has. */
  ahead: z.number(),
  /** Commits that branch has and this checkout doesn't. */
  behind: z.number(),
})

export const branchCommitSchema = z.object({
  subject: z.string(),
  body: z.string(),
})

export const createdPullRequestSchema = z.object({
  url: z.string(),
  /** It was open already, so nothing was made. */
  existed: z.boolean(),
})

export type FileStatus = z.infer<typeof fileStatusSchema>
export type ChangedFile = z.infer<typeof changedFileSchema>
export type GitHost = z.infer<typeof gitHostSchema>
export type GitStatus = z.infer<typeof gitStatusSchema>
export type BranchCommit = z.infer<typeof branchCommitSchema>
export type CreatedPullRequest = z.infer<typeof createdPullRequestSchema>
