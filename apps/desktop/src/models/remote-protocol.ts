import { z } from "zod"

/**
 * What T3 Code's apps send, protocol version 2. Only the parts rcode uses are
 * checked, so a newer app that sends more still works.
 */

/** Apps only know their own by its type too, so it's sent back as it came. */
const requestId = z.union([z.string(), z.number()])

export type RequestId = z.infer<typeof requestId>

export const rpcMessageSchema = z.discriminatedUnion("_tag", [
  z.object({
    _tag: z.literal("Request"),
    id: requestId,
    tag: z.string(),
    payload: z.unknown(),
  }),
  z.object({ _tag: z.literal("Ack"), requestId }),
  z.object({ _tag: z.literal("Interrupt"), requestId }),
  z.object({ _tag: z.literal("Ping") }),
  z.object({ _tag: z.literal("Eof") }),
])

const id = z.string().min(1).max(500)
const text = z.string().max(400_000)

const modelSelectionSchema = z.object({
  instanceId: z.string(),
  model: z.string(),
  options: z.array(z.object({ id: z.string(), value: z.unknown() })).optional(),
})

export type ModelSelection = z.infer<typeof modelSelectionSchema>

export const runtimeModeSchema = z.enum([
  "approval-required",
  "auto-accept-edits",
  "auto",
  "full-access",
])

export type RuntimeMode = z.infer<typeof runtimeModeSchema>

const attachmentsSchema = z.array(z.object({ id })).max(50)

export const threadInputSchema = z.object({ threadId: id })
export const turnItemInputSchema = z.object({ threadId: id, itemId: id })

export const refreshInputSchema = z.object({
  limitsOnly: z.boolean().optional(),
})

export const uploadSchema = z.object({
  threadId: id,
  messageId: id,
  attachments: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(255),
        mimeType: z
          .string()
          .max(100)
          .regex(/^image\//i),
        dataUrl: z.string(),
      })
    )
    .max(10),
})

export const launchSchema = z.object({
  commandId: id,
  threadId: id.optional(),
  reuseExistingThread: z.boolean().optional(),
  projectId: id,
  title: z.string(),
  generateTitle: z.boolean().optional(),
  modelSelection: modelSelectionSchema,
  runtimeMode: runtimeModeSchema,
  // T3 Code's `default` or `plan`. Older apps leave it out.
  interactionMode: z.string().optional(),
  workspaceStrategy: z.discriminatedUnion("type", [
    z.object({ type: z.literal("root") }),
    z.object({
      type: z.literal("existing_worktree"),
      worktreePath: z.string(),
    }),
    z.object({
      type: z.literal("worktree"),
      baseRef: z.string().optional(),
      branch: z.string().optional(),
      startFromOrigin: z.boolean().optional(),
    }),
  ]),
  initialMessage: z
    .object({
      messageId: id.optional(),
      text,
      attachments: attachmentsSchema,
    })
    .optional(),
})

export type LaunchInput = z.infer<typeof launchSchema>

const base = { commandId: id, threadId: id }

/** A sidebar group as T3 Code's apps send it, joined by its id. */
export const remoteGroupSchema = z.object({
  id: z.string().regex(/^[\w-]{1,64}$/),
  name: z.string().trim().min(1).max(80),
  icon: z.object({ color: z.string().optional() }).loose().optional(),
})

export type RemoteGroup = z.infer<typeof remoteGroupSchema>

/** The commands rcode follows. Any other is refused by name. */
export const commandSchema = z.discriminatedUnion("type", [
  z.object({
    ...base,
    type: z.literal("message.dispatch"),
    messageId: id,
    text,
    attachments: attachmentsSchema,
    modelSelection: modelSelectionSchema.optional(),
    // Set when it asks to do a plan, which takes the chat out of plan mode.
    sourcePlanRef: z.object({ threadId: id, planId: z.string() }).optional(),
    deliveryIntent: z.enum(["auto", "steer", "restart"]).optional(),
    dispatchMode: z.object({
      type: z.enum([
        "defer_start",
        "steer_active",
        "restart_active",
        "queue_after_active",
        "start_immediately",
      ]),
    }),
  }),
  z.object({ ...base, type: z.literal("run.interrupt"), runId: id }),
  z.object({ ...base, type: z.literal("thread.stop") }),
  z.object({
    ...base,
    type: z.literal("runtime-request.respond"),
    requestId: id,
    decision: z
      .enum(["accept", "acceptForSession", "acceptAlways", "decline", "cancel"])
      .optional(),
    answers: z.record(z.string(), z.unknown()).optional(),
  }),
  z.object({ ...base, type: z.literal("thread.archive") }),
  z.object({ ...base, type: z.literal("thread.unarchive") }),
  z.object({
    ...base,
    type: z.literal("thread.delete"),
    onlyIfUnused: z.boolean().optional(),
  }),
  z.object({ ...base, type: z.literal("thread.settle") }),
  z.object({ ...base, type: z.literal("thread.unsettle") }),
  z.object({
    ...base,
    type: z.literal("thread.snooze"),
    snoozedUntil: z.string(),
  }),
  z.object({ ...base, type: z.literal("thread.unsnooze") }),
  z.object({ ...base, type: z.literal("thread.pin") }),
  z.object({ ...base, type: z.literal("thread.unpin") }),
  z.object({
    ...base,
    type: z.literal("thread.visit"),
    visitedAt: z.string(),
  }),
  z.object({ ...base, type: z.literal("thread.mark-unread") }),
  z.object({
    ...base,
    type: z.literal("thread.group.set"),
    group: remoteGroupSchema.nullable(),
    expectedGroup: remoteGroupSchema.nullable().optional(),
  }),
  z.object({
    ...base,
    type: z.literal("thread.workspace.move"),
    projectId: id,
    worktreePath: z.string().nullable(),
    expectedProjectId: id,
    expectedWorktreePath: z.string().nullable(),
  }),
  z.object({
    ...base,
    type: z.literal("thread.metadata.update"),
    title: z.string().optional(),
    branch: z.string().nullable().optional(),
    worktreePath: z.string().nullable().optional(),
  }),
  z.object({
    ...base,
    type: z.literal("thread.model-selection.set"),
    modelSelection: modelSelectionSchema,
  }),
  z.object({
    ...base,
    type: z.literal("thread.runtime-mode.set"),
    runtimeMode: runtimeModeSchema,
  }),
  z.object({
    ...base,
    type: z.literal("thread.interaction-mode.set"),
    interactionMode: z.string(),
  }),
  z.object({ ...base, type: z.literal("queued-run.cancel"), runId: id }),
  z.object({ ...base, type: z.literal("queued-run.start"), runId: id }),
  z.object({ ...base, type: z.literal("queued-run.edit"), runId: id, text }),
  z.object({
    ...base,
    type: z.literal("queued-message.promote-to-steer"),
    queuedRunId: id,
  }),
  z.object({ ...base, type: z.literal("queue.resume") }),
])

export type RemoteCommand = z.infer<typeof commandSchema>
export type CommandOf<Type extends RemoteCommand["type"]> = Extract<
  RemoteCommand,
  { type: Type }
>
