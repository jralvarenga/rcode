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
export const gitHostSchema = z.enum([
  "github",
  "gitlab",
  "bitbucket",
  "origin",
  "forgejo",
  "bitbucketDataCenter",
  "azure",
])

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
  /** Whether `ahead` and `behind` were read from that branch, not guessed. */
  trackingKnown: z.boolean().optional(),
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

/** What a commit would have, for the model that writes its message. */
export const commitContextSchema = z.object({
  summary: z.string(),
  patch: z.string(),
})

/** What a pull request would have, for the model that writes it. */
export const pullRequestContextSchema = commitContextSchema.extend({
  base: z.string(),
  commits: z.string(),
})

export const visibilitySchema = z.enum(["private", "public"])

export const publishedSchema = z.object({
  /** `owner/name`, as the host spells it. */
  repository: z.string(),
  url: z.string(),
  /** The branch that was pushed, or `null` before the first commit. */
  branch: z.string().nullable(),
  /** The repository was made and is the remote, but the push failed. */
  pushError: z.string().nullable(),
})

export type FileStatus = z.infer<typeof fileStatusSchema>
export type ChangedFile = z.infer<typeof changedFileSchema>
export type GitHost = z.infer<typeof gitHostSchema>
export type GitStatus = z.infer<typeof gitStatusSchema>
export type BranchCommit = z.infer<typeof branchCommitSchema>
export type CommitContext = z.infer<typeof commitContextSchema>
export type PullRequestContext = z.infer<typeof pullRequestContextSchema>
export type Visibility = z.infer<typeof visibilitySchema>
export type Published = z.infer<typeof publishedSchema>
export type CreatedPullRequest = z.infer<typeof createdPullRequestSchema>
