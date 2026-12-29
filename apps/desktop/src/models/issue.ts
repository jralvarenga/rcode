import { z } from "zod"

import { pullRequestStateSchema } from "@/models/pull-request"

/** The trackers rcode reads issues from (FR-IS-1). */
export const trackerSchema = z.enum([
  "github",
  "gitlab",
  "linear",
  "jira",
  "clickup",
])

export const issueAccountSchema = z.object({
  tracker: trackerSchema,
  /** `github.com`, a GitLab instance, `linear.app`, a Jira site. */
  host: z.string(),
  login: z.string(),
})

export const issuePersonSchema = z.object({
  /** The name people read. */
  login: z.string(),
  /** What a change names them by, when it isn't `login`. */
  id: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  isBot: z.boolean(),
})

export const issueLabelSchema = z.object({
  name: z.string(),
  /** What a change names it by, when it isn't its name. */
  id: z.string().nullable(),
  /** Six hexadecimal digits, without `#`. */
  color: z.string().nullable(),
})

/** Where an issue stands, in its tracker's own words. */
export const issueStateSchema = z.object({
  category: z.enum(["open", "closed"]),
  name: z.string(),
  color: z.string().nullable(),
})

export const issueSummarySchema = z.object({
  tracker: trackerSchema,
  /** Which account reads it. */
  host: z.string(),
  /** Where it lives, as people say it: a repository, a team, a list. */
  place: z.string(),
  /** `12`, `ENG-12`, or a ClickUp task's id. */
  key: z.string(),
  url: z.string(),
  title: z.string(),
  author: issuePersonSchema.nullable(),
  state: issueStateSchema,
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  closedAt: z.coerce.date().nullable(),
  assignees: z.array(issuePersonSchema),
  labels: z.array(issueLabelSchema),
  /** `null` when the tracker's list doesn't say. */
  commentCount: z.number().nullable(),
  /** 1 is urgent and 4 is low, on the trackers that have one. */
  priority: z.number().nullable(),
  /** A date (`2026-05-01`), or a date and time. */
  dueAt: z.string().nullable(),
})

export const issueInboxSchema = z.object({
  login: z.string(),
  /** A short sentence when the lists can't be complete. */
  notice: z.string().nullable(),
  assigned: z.array(issueSummarySchema),
  created: z.array(issueSummarySchema),
  involved: z.array(issueSummarySchema),
  others: z.array(issueSummarySchema),
  closed: z.array(issueSummarySchema),
})

export const issueCommentSchema = z.object({
  id: z.string(),
  person: issuePersonSchema.nullable(),
  body: z.string(),
  at: z.coerce.date(),
  /** Only the team sees it, on a Jira service desk. */
  isInternal: z.boolean(),
})

export const issueEventSchema = z.object({
  id: z.string(),
  kind: z.enum([
    "closed",
    "reopened",
    "stateChanged",
    "labeled",
    "unlabeled",
    "assigned",
    "unassigned",
    "renamed",
    "referenced",
    "note",
  ]),
  person: issuePersonSchema.nullable(),
  at: z.coerce.date(),
  /** The label, person, state or title it's about. */
  detail: z.string().nullable(),
  url: z.string().nullable(),
})

export const issueDetailSchema = issueSummarySchema.extend({
  /** Markdown, or Jira's JSON document. */
  body: z.string(),
  format: z.enum(["markdown", "adf"]),
  /** Oldest first. */
  comments: z.array(issueCommentSchema),
  hasOlderComments: z.boolean(),
  events: z.array(issueEventSchema),
  linkedPullRequests: z.array(
    z.object({
      title: z.string(),
      url: z.string(),
      state: pullRequestStateSchema.nullable().catch(null),
    })
  ),
  /** Every state it can be moved to, and the one it's in. */
  states: z.array(issueStateSchema),
  permissions: z.object({
    edit: z.boolean(),
    state: z.boolean(),
    comment: z.boolean(),
    labels: z.boolean(),
    assignees: z.boolean(),
  }),
  hasOneAssignee: z.boolean(),
  hasPriority: z.boolean(),
  /** Whether rcode can set its dates and time estimate. */
  hasSchedule: z.boolean(),
  startAt: z.string().nullable(),
  estimateMinutes: z.number().nullable(),
  /** Whether what rcode comments stays inside the team. */
  commentsInternally: z.boolean(),
})

export const issueChoicesSchema = z.object({
  people: z.array(issuePersonSchema),
  labels: z.array(issueLabelSchema),
})

export const issuePlacesSchema = z.array(
  z.object({ id: z.string(), name: z.string() })
)

export type TrackerId = z.infer<typeof trackerSchema>
export type IssueAccount = z.infer<typeof issueAccountSchema>
export type IssuePerson = z.infer<typeof issuePersonSchema>
export type IssueLabel = z.infer<typeof issueLabelSchema>
export type IssueState = z.infer<typeof issueStateSchema>
export type IssueSummary = z.infer<typeof issueSummarySchema>
export type IssueInbox = z.infer<typeof issueInboxSchema>
export type IssueComment = z.infer<typeof issueCommentSchema>
export type IssueEvent = z.infer<typeof issueEventSchema>
export type IssueDetail = z.infer<typeof issueDetailSchema>
export type IssueChoices = z.infer<typeof issueChoicesSchema>
export type IssuePlace = z.infer<typeof issuePlacesSchema>[number]

/** A change to an issue, as `issue_edit` takes it. Dates are milliseconds. */
export type IssueChange =
  | { kind: "title"; title: string }
  | { kind: "body"; body: string; expected: string }
  | { kind: "state"; name: string }
  | { kind: "label"; id: string; add: boolean }
  | { kind: "assignee"; id: string; add: boolean }
  | { kind: "comment"; body: string }
  | { kind: "priority"; level: number | null }
  | {
      kind: "schedule"
      startAt: number | null
      dueAt: number | null
      estimateMinutes: number | null
    }

/** An issue to create. Dates are milliseconds. */
export type NewIssue = {
  /** An `IssuePlace`'s id. */
  place: string
  title: string
  body: string
  priority: number | null
  startAt: number | null
  dueAt: number | null
  estimateMinutes: number | null
}

/** What connects a tracker without a CLI. */
export type TrackerForm = { token: string; site?: string; email?: string }
