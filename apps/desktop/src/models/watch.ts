import { z } from "zod"

/** Longest an agent may ask a watch to wait for anything, in minutes. */
export const MAX_TIMEOUT_MINUTES = 24 * 60

const label = z.string().trim().min(1).max(80).optional()
const timeout = z.number().positive().max(MAX_TIMEOUT_MINUTES).optional()
const common = { label, timeout }

/** Where pull requests and checks are read. rcode tells from the link or the folder's remote, so an agent only names it for a self-managed host it can't tell. */
export const watchHostSchema = z.enum([
  "github",
  "gitlab",
  "bitbucket",
  "forgejo",
  "bitbucketDataCenter",
  "origin",
  "azure",
])
export type WatchHost = z.infer<typeof watchHostSchema>

/**
 * What an agent asks rcode to watch for it, written as JSON in an
 * `rcode-watch` code block. rcode wakes it with a message when it changes.
 */
export const watchSpecSchema = z.discriminatedUnion("kind", [
  z.object({
    ...common,
    kind: z.literal("pullRequest"),
    pr: z.union([
      z.number().int().positive().max(999_999_999),
      z
        .string()
        .trim()
        .regex(
          /^([#!]?\d{1,9}|https:\/\/\S+\/(pull|merge_requests|pull-requests)\/\d+\S*)$/,
          "Use its number or link"
        ),
    ]),
    host: watchHostSchema.optional(),
  }),
  z.object({
    ...common,
    kind: z.literal("checks"),
    ref: z
      .string()
      .trim()
      .regex(/^[^\s-][^\s]{0,254}$/, "Use a branch, tag or commit"),
    host: watchHostSchema.optional(),
  }),
  z.object({
    ...common,
    kind: z.literal("command"),
    command: z.string().trim().min(1).max(2000),
    until: z.enum(["success", "failure", "change"]).default("success"),
    every: z.number().min(10).max(3600).default(30),
  }),
  z.object({
    ...common,
    kind: z.literal("file"),
    path: z.string().startsWith("/", "Use its absolute path"),
    text: z.string().min(1).max(200).optional(),
  }),
  z.object({
    ...common,
    kind: z.literal("process"),
    pid: z.number().int().min(2).max(2_147_483_647),
  }),
  z.object({
    ...common,
    kind: z.literal("url"),
    url: z.url({ protocol: /^https?$/, hostname: /.+/ }),
    status: z.number().int().min(100).max(599).optional(),
    every: z.number().min(5).max(3600).default(10),
  }),
  z.object({
    ...common,
    kind: z.literal("timer"),
    /** Minutes from now. */
    after: z.number().positive().max(MAX_TIMEOUT_MINUTES),
  }),
])

export type WatchSpec = z.infer<typeof watchSpecSchema>
export type WatchKind = WatchSpec["kind"]

const checkSchema = z.object({
  name: z.string(),
  status: z.enum([
    "queued",
    "running",
    "passed",
    "failed",
    "skipped",
    "cancelled",
  ]),
  url: z.string().nullable(),
})

/** A review, a comment, or a comment on a line of the diff. */
const noteSchema = z.object({
  /** The host's own id. Missing from watches saved before it was kept. */
  id: z.string().optional(),
  author: z.string(),
  state: z.string(),
  at: z.string(),
  /** When it was last edited, or `at`. */
  updated: z.string().optional(),
  body: z.string(),
  path: z.string().nullable().optional(),
  line: z.number().nullable().optional(),
})

/** How a watched thing stood when rcode last looked. */
export const watchSnapshotSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("pullRequest"),
    host: watchHostSchema.default("github"),
    number: z.number(),
    title: z.string(),
    url: z.string(),
    state: z.enum(["open", "draft", "merged", "closed"]),
    head: z.string(),
    checks: z.array(checkSchema),
    reviews: z.array(noteSchema),
    comments: z.array(noteSchema),
    reviewDecision: z.string().nullable(),
    mergeable: z.string().nullable(),
  }),
  z.object({
    kind: z.literal("checks"),
    host: watchHostSchema.default("github"),
    sha: z.string(),
    checks: z.array(checkSchema),
  }),
  z.object({
    kind: z.literal("command"),
    exitCode: z.number().nullable(),
    output: z.string(),
  }),
  z.object({
    kind: z.literal("file"),
    exists: z.boolean(),
    size: z.number(),
    modified: z.number(),
    matches: z.number(),
    lastMatchEnd: z.number().nullable().optional(),
    line: z.string().nullable(),
  }),
  z.object({ kind: z.literal("process"), running: z.boolean() }),
  z.object({
    kind: z.literal("url"),
    status: z.number().nullable(),
    error: z.string().nullable(),
  }),
])

export type WatchSnapshot = z.infer<typeof watchSnapshotSchema>
export type WatchCheck = z.infer<typeof checkSchema>
export type WatchNote = z.infer<typeof noteSchema>

/**
 * - `approval`: a command that waits for the person to allow it.
 * - `watching`: rcode looks at it from time to time.
 * - The rest are over: `done` saw what it waited for, `stopped` was ended by
 *   the person, `expired` ran out of time and `failed` couldn't be read.
 */
export type WatchStatus =
  "approval" | "watching" | "done" | "stopped" | "expired" | "failed"

/** Something a watch told the agent. */
export type WatchEvent = {
  at: number
  /** One line, such as "All 6 checks passed". */
  title: string
}

export const watchEventSchema = z.object({
  at: z.number(),
  title: z.string(),
}) satisfies z.ZodType<WatchEvent>

export type Watch = {
  id: string
  /** The reply that asked for it. */
  turnId: string
  /** The block as the agent wrote it, to find the watch from the reply. */
  source: string
  /** Missing when the block couldn't be read. */
  spec?: WatchSpec
  status: WatchStatus
  createdAt: number
  /** When it gives up. */
  until: number
  /** Why it waits for the person, or why it failed. */
  reason?: string
  snapshot?: WatchSnapshot
  checkedAt?: number
  /** When it looks next, while it watches. */
  nextAt?: number
  /** Reads that failed in a row. */
  errors: number
  error?: string
  events: WatchEvent[]
  endedAt?: number
}

export const watchSchema = z.object({
  id: z.string(),
  turnId: z.string(),
  source: z.string(),
  spec: watchSpecSchema.optional(),
  status: z.enum([
    "approval",
    "watching",
    "done",
    "stopped",
    "expired",
    "failed",
  ]),
  createdAt: z.number(),
  until: z.number(),
  reason: z.string().optional(),
  snapshot: watchSnapshotSchema.optional(),
  checkedAt: z.number().optional(),
  nextAt: z.number().optional(),
  errors: z.number(),
  error: z.string().optional(),
  events: z.array(watchEventSchema),
  endedAt: z.number().optional(),
}) satisfies z.ZodType<Watch>

/** What a message a watch sent says about it, to show it as one. */
export type WatchOrigin = {
  id: string
  /** `invalid` for a block that couldn't be read, `task` for a chat its agent
   * handed work to, and `secret` for what it asked for in a private card. */
  kind: WatchKind | "invalid" | "task" | "secret"
  /** What it watched, such as "Pull request #17". */
  subject: string
  /** What happened, such as "All 6 checks passed". */
  title: string
  at?: number
}

export const watchOriginSchema = z.object({
  id: z.string(),
  kind: z.enum([
    "pullRequest",
    "checks",
    "command",
    "file",
    "process",
    "url",
    "timer",
    "invalid",
    "task",
    "secret",
  ]),
  subject: z.string(),
  title: z.string(),
  at: z.number().optional(),
}) satisfies z.ZodType<WatchOrigin>
