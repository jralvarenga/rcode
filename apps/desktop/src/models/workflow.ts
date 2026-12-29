import { z } from "zod"
import type { ChatModel } from "@/models/chat"
import { accessSchema, chatModelSchema } from "@/models/history"
import { scheduleSchema } from "@/models/orchestration"

export const MAX_STEPS = 20
export const MAX_RETRIES = 3

/** What starts a workflow besides the person, and what it remembers of it. */
const triggerSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("schedule"),
    schedule: scheduleSchema,
    /** Missing while it's paused, or when it has run for the last time. */
    nextRunAt: z.number().optional(),
  }),
  z.object({
    type: z.literal("pullRequest"),
    /** Ones opened after this are new. Missing while it's paused. */
    since: z.number().optional(),
  }),
])

export type WorkflowTrigger = z.infer<typeof triggerSchema>

const stepBase = {
  /** Named by its author, so later steps can use its result. */
  id: z.string(),
  title: z.string(),
}
/** How often a failure is tried again. Only what is safe to repeat has any. */
const retries = z.number().int().min(0).max(MAX_RETRIES)

const stepSchema = z.discriminatedUnion("kind", [
  z.object({
    ...stepBase,
    kind: z.literal("agent"),
    prompt: z.string(),
    model: chatModelSchema as z.ZodType<ChatModel>,
    effort: z.string().optional(),
    access: accessSchema,
    retries,
  }),
  z.object({
    ...stepBase,
    kind: z.literal("script"),
    projectId: z.string(),
    /** One saved in the project. Its command is read when it runs. */
    scriptId: z.string(),
    retries,
  }),
  z.object({
    ...stepBase,
    kind: z.literal("approval"),
    message: z.string().optional(),
  }),
  z.object({
    ...stepBase,
    kind: z.literal("wait"),
    minutes: z.number().positive(),
  }),
])

export type WorkflowStep = z.infer<typeof stepSchema>
export type AgentStep = Extract<WorkflowStep, { kind: "agent" }>
export type ApprovalStep = Extract<WorkflowStep, { kind: "approval" }>
export type ScriptStep = Extract<WorkflowStep, { kind: "script" }>

const workspaceSchema = z.enum(["checkout", "worktree"])

/** Steps that run one after the other, for the person or on a trigger (FR-OR-8). */
export const workflowSchema = z.object({
  id: z.string(),
  title: z.string(),
  steps: z.array(stepSchema).min(1),
  triggers: z.array(triggerSchema),
  /** The project's folder it works in. */
  folder: z.string().optional(),
  /** Its folder as it is, or one new worktree for all the steps of a run. */
  workspace: workspaceSchema,
  /** Whether its triggers start it. The person always can. */
  isEnabled: z.boolean(),
  createdAt: z.number(),
})

export type Workflow = z.infer<typeof workflowSchema>

/** How a step of a run stands. */
const stepStateSchema = z.object({
  /**
   * `waiting` is for an answer or a time. A `failed` one is tried again at
   * `wakeAt`, and without it holds the run until the person says.
   */
  status: z.enum(["pending", "running", "waiting", "failed", "completed"]),
  attempts: z.number(),
  startedAt: z.number().optional(),
  endedAt: z.number().optional(),
  /** When a wait is over, or a failure is tried again. */
  wakeAt: z.number().optional(),
  /** The chat an agent works in, noted before it starts. */
  chatId: z.string().optional(),
  /** What it answered, printed or was told, for later steps. */
  output: z.string().optional(),
  error: z.string().optional(),
})

export type StepState = z.infer<typeof stepStateSchema>

export const runOriginSchema = z.enum([
  "person",
  "agent",
  "schedule",
  "pullRequest",
])

/** One time a workflow runs, saved at every step so it survives a restart. */
export const workflowRunSchema = z
  .object({
    id: z.string(),
    workflowId: z.string(),
    /** Names what started it, so the same thing never starts it twice. */
    key: z.string(),
    title: z.string(),
    origin: runOriginSchema,
    input: z.string().optional(),
    /** As they were when it started: later edits are for later runs. */
    steps: z.array(stepSchema).min(1),
    /** One for each step, in the same order. */
    states: z.array(stepStateSchema),
    folder: z.string().optional(),
    workspace: workspaceSchema,
    /** The worktree its first agent made, and its branch. */
    worktree: z.string().optional(),
    branch: z.string().optional(),
    /**
     * `queued` waits for another run of its workflow, `paused` for the person.
     * A `stopped` one was turned down at an approval.
     */
    status: z.enum([
      "queued",
      "running",
      "paused",
      "completed",
      "stopped",
      "cancelled",
    ]),
    startedAt: z.number(),
    updatedAt: z.number(),
    endedAt: z.number().optional(),
  })
  .refine(({ steps, states }) => steps.length === states.length)

export type WorkflowRun = z.infer<typeof workflowRunSchema>
