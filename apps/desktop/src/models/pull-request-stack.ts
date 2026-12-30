import { z } from "zod"

import { mergeMethodSchema } from "@/models/pull-request"

/** The merged pull request the bottom of a stack sat on. */
export const mergedBelowSchema = z.object({
  number: z.number(),
  headSha: z.string(),
  /** Where it was merged, which the stack goes on from. */
  baseRef: z.string(),
})

export const stackMemberSchema = z.object({
  url: z.string(),
  number: z.number(),
  title: z.string(),
  state: z.enum(["open", "draft"]),
  headRef: z.string(),
  headSha: z.string(),
  baseRef: z.string(),
  /** The member it sits on, by number. */
  parent: z.number().nullable(),
  isFork: z.boolean(),
  /** Whether this account can push to its branch. */
  canPush: z.boolean(),
  /** GitHub's `mergeStateStatus`, lowercased, as it stood when read. */
  mergeStatus: z.string(),
  canBypass: z.boolean(),
  mergedBelow: mergedBelowSchema.nullable(),
})

export const nativeStackSchema = z.object({
  number: z.number(),
  base: z.string(),
  /** Bottom first, merged ones included. */
  layers: z.array(
    z.object({
      number: z.number(),
      headSha: z.string().nullable(),
      state: z.enum(["open", "merged", "closed"]),
      isDraft: z.boolean(),
    })
  ),
})

/** A whole stack of GitHub pull requests, as `pull_request_stack_plan` reads it. */
export const stackPlanSchema = z.object({
  repository: z.string(),
  defaultBranch: z.string(),
  methods: z.array(mergeMethodSchema),
  defaultMethod: mergeMethodSchema.nullable(),
  canWrite: z.boolean(),
  /** Base first, every parent before its children. */
  members: z.array(stackMemberSchema),
  /** GitHub's own stack, when the repository has them. */
  native: nativeStackSchema.nullable(),
})

export const rebaseProgressSchema = z.object({
  number: z.number().nullable(),
  status: z.enum([
    "fetching",
    "rebasing",
    "rebased",
    "unchanged",
    "pushing",
    "pushed",
    "retargeting",
    "retargeted",
  ]),
})

export const rebaseReportSchema = z.object({
  layers: z.array(
    z.object({
      number: z.number(),
      pushed: z.boolean(),
      /** Commits whose changes what's below already had. */
      leftOut: z.number(),
      retargeted: z.string().nullable(),
    })
  ),
  failure: z
    .object({ number: z.number().nullable(), message: z.string() })
    .nullable(),
})

export type StackPlan = z.infer<typeof stackPlanSchema>
export type StackMember = z.infer<typeof stackMemberSchema>
export type RebaseProgress = z.infer<typeof rebaseProgressSchema>
export type RebaseReport = z.infer<typeof rebaseReportSchema>
