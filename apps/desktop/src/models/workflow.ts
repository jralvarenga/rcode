import { z } from "zod"
import type { ChatModel } from "@/models/chat"
import { accessSchema, chatModelSchema } from "@/models/history"
import { scheduleSchema } from "@/models/orchestration"

export const MAX_STEPS = 20
export const MAX_RETRIES = 3
/** A webhook's name: short, and unique in its workflow. */
export const HOOK_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/

const filterPath = z.string().min(1).max(200)

/**
 * A test a webhook's request must pass to start a run, after T3 Code's
 * webhook filters (MIT). `path` is read like a step's place, such as
 * `body.action` or `headers.x-github-event`.
 */
export const webhookFilterSchema = z.discriminatedUnion("op", [
  z.object({
    path: filterPath,
    op: z.literal("equals"),
    value: z.string().max(1000),
  }),
  z.object({
    path: filterPath,
    op: z.literal("notEquals"),
    value: z.string().max(1000),
  }),
  z.object({
    path: filterPath,
    op: z.literal("startsWith"),
    value: z.string().max(1000),
  }),
  z.object({
    path: filterPath,
    op: z.literal("in"),
    value: z.array(z.string().max(1000)).min(1).max(50),
  }),
  z.object({ path: filterPath, op: z.literal("exists") }),
])

export type WebhookFilter = z.infer<typeof webhookFilterSchema>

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
  z.object({
    type: z.literal("webhook"),
    name: z.string().regex(HOOK_NAME),
    /** In its address. Only the person sees it, never an agent. */
    token: z.string().min(32),
    /**
     * Says which requests are the same delivery, such as `{{body.id}}`.
     * Without it, the sender's own delivery header does.
     */
    key: z.string().max(200).optional(),
    /** All of them must pass, or the request starts nothing. */
    filters: z.array(webhookFilterSchema).max(10).optional(),
  }),
])

export type WorkflowTrigger = z.infer<typeof triggerSchema>
export type WebhookTrigger = Extract<WorkflowTrigger, { type: "webhook" }>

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
    resultSchema: z.string().optional(),
    data: z.string().optional(),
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
    expectedCommand: z.string().optional(),
    approvalId: z.string().optional(),
    retries,
  }),
  z.object({
    ...stepBase,
    kind: z.literal("approval"),
    message: z.string().optional(),
    choices: z.array(z.string()).optional(),
    command: z.string().optional(),
  }),
  z.object({
    ...stepBase,
    kind: z.literal("checkpoint"),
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

export const MAX_SOURCE = 24_000

export const callSchema = z.object({
  name: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/),
  kind: z.enum([
    "agent",
    "script",
    "approve",
    "ask",
    "wait",
    "parallel",
    "step",
    "title",
    "stop",
  ]),
  args: z.string().max(24_000),
})
export type ScriptCall = z.infer<typeof callSchema>
const batchSchema = z.object({
  calls: z.array(callSchema).min(1).max(12),
  results: z.array(z.string()).optional(),
})
export type ScriptBatch = z.infer<typeof batchSchema>

const scriptDefinitionSchema = z.object({
  source: z.string().min(1).max(MAX_SOURCE),
  access: accessSchema,
  model: chatModelSchema as z.ZodType<ChatModel>,
  effort: z.string().optional(),
  webhookPaths: z.array(z.string()).max(20).optional(),
})
/** An ordered list of steps or a TypeScript definition (FR-OR-8). */
export const workflowSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    steps: z.array(stepSchema),
    script: scriptDefinitionSchema.optional(),
    triggers: z.array(triggerSchema),
    /** The project's folder it works in. */
    folder: z.string().optional(),
    /** Its folder as it is, or one new worktree for all the steps of a run. */
    workspace: workspaceSchema,
    /** Whether its triggers start it. The person always can. */
    isEnabled: z.boolean(),
    createdAt: z.number(),
  })
  .refine(({ steps, script }) =>
    script ? steps.length === 0 : steps.length > 0
  )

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
  correctionId: z.string().optional(),
  correctionAfter: z.string().optional(),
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
  "webhook",
])

/**
 * What a webhook's request brought in, read when its run started: only the
 * places its steps use, cut short, with credentials redacted.
 */
const runHookSchema = z.object({
  /** Which of the workflow's webhooks it was. */
  name: z.string(),
  /** Marks what came from the request in agents' prompts, the same all run. */
  tag: z.string(),
  /** By place, such as `input` or `body.pull_request.title`. */
  values: z.record(z.string(), z.string()),
})

export type RunHook = z.infer<typeof runHookSchema>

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
    /** For a run a webhook started. Its text is untrusted. */
    hook: runHookSchema.optional(),
    /** A snapshot of ordered steps, or the calls recorded so far for a script. */
    steps: z.array(stepSchema),
    script: scriptDefinitionSchema
      .extend({
        batches: z.array(batchSchema).max(80),
        error: z.string().optional(),
        result: z.string().optional(),
        stopped: z.boolean().optional(),
        held: z.boolean().optional(),
      })
      .optional(),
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
  .refine(
    ({ steps, states, script }) =>
      steps.length === states.length && (Boolean(script) || steps.length > 0)
  )

export type WorkflowRun = z.infer<typeof workflowRunSchema>
