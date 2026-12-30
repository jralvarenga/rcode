// Requests to workflows' webhooks (FR-OR-8), after T3 Code's `deliver` (MIT).
// Rust checks each request's hook and token, then asks this page, which holds
// the workflows, to start the run.
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import { requestPlaces } from "@/lib/workflows/definition"
import { runWorkflow, TooManyRunsError } from "@/lib/workflows/runner"
import { changeWorkflow, useWorkflowStore } from "@/lib/workflows/store"
import {
  deliveryKey,
  failedFilter,
  hookIdOf,
  makeHookToken,
  makeTag,
  readValues,
} from "@/lib/workflows/webhook"
import type { WebhookTrigger, Workflow } from "@/models/workflow"

/** New runs one webhook may start in a minute, as T3's relay allows. */
export const HOOK_RUNS_PER_MINUTE = 60
const MINUTE_MS = 60_000
/** How soon telling Rust the hooks is tried again after it failed. */
const RETRY_MS = 5000

const deliverySchema = z.object({
  hookId: z.string(),
  request: z.object({
    method: z.string(),
    headers: z.record(z.string(), z.string()),
    query: z.string(),
    body: z.string(),
  }),
})

/** What the page tells Rust about a request, which it turns into a status. */
export type HookAnswer =
  | { status: "accepted"; runId: string }
  | { status: "filtered"; reason: string }
  | {
      status: "notFound" | "paused" | "rateLimited" | "tooManyRuns" | "notReady"
    }

type Found = { workflow: Workflow; trigger: WebhookTrigger }

/** Every webhook of some workflows, by its id. */
export function listHooks(
  workflows: readonly Workflow[]
): (Found & { hookId: string })[] {
  return workflows.flatMap((workflow) =>
    workflow.triggers.flatMap((trigger) =>
      trigger.type === "webhook"
        ? [{ workflow, trigger, hookId: hookIdOf(workflow.id, trigger.name) }]
        : []
    )
  )
}

/** When each hook started its latest runs. */
const starts = new Map<string, number[]>()

/** Starts the run a webhook's request asks for, once it's saved. */
export async function deliverHook(payload: unknown): Promise<HookAnswer> {
  const { isLoaded, isFailed, workflows } = useWorkflowStore.getState()
  if (!isLoaded || isFailed) return { status: "notReady" }
  const { hookId, request } = deliverySchema.parse(payload)
  const found = listHooks(workflows).find((hook) => hook.hookId === hookId)
  if (!found) return { status: "notFound" }
  const { workflow, trigger } = found
  if (!workflow.isEnabled) return { status: "paused" }
  const reason = trigger.filters && failedFilter(trigger.filters, request)
  if (reason) return { status: "filtered", reason }
  const key = await deliveryKey(trigger, request)
  // As they are by now, since making the key takes a moment.
  const known = useWorkflowStore
    .getState()
    .runs.find((run) => run.workflowId === workflow.id && run.key === key)
  // A sender's retry starts nothing, so it takes none of the minute.
  if (known) return { status: "accepted", runId: known.id }
  const now = Date.now()
  const recent = (starts.get(hookId) ?? []).filter((at) => now - at < MINUTE_MS)
  if (recent.length >= HOOK_RUNS_PER_MINUTE) return { status: "rateLimited" }
  starts.set(hookId, [...recent, now])
  try {
    const run = await runWorkflow(workflow.id, {
      origin: "webhook",
      key,
      hook: {
        name: trigger.name,
        tag: makeTag(),
        values: readValues(
          workflow.script
            ? ["input", ...(workflow.script.webhookPaths ?? [])]
            : requestPlaces(workflow.steps),
          request
        ),
      },
    })
    return { status: "accepted", runId: run.id }
  } catch (error) {
    if (error instanceof TooManyRunsError) return { status: "tooManyRuns" }
    throw error
  }
}

let isStarted = false

/** Tells Rust which webhooks there are, once they're read and at each change. */
export function startHooks(): void {
  if (isStarted) return
  isStarted = true
  let said: string | undefined
  let isSaying = false
  // One at a time, since commands can overtake each other and an old token
  // would work again.
  const say = (): void => {
    if (isSaying) return
    const { isLoaded, isFailed, workflows } = useWorkflowStore.getState()
    if (!isLoaded || isFailed) return
    const hooks = listHooks(workflows).map(({ hookId, trigger }) => ({
      id: hookId,
      token: trigger.token,
    }))
    const text = JSON.stringify(hooks)
    if (text === said) return
    isSaying = true
    void callDesktop("set_workflow_hooks", { hooks }, z.null()).then(
      () => {
        said = text
        isSaying = false
        // They can have changed meanwhile.
        say()
      },
      () => {
        isSaying = false
        setTimeout(say, RETRY_MS)
      }
    )
  }
  useWorkflowStore.subscribe(say)
  say()
}

/**
 * Gives a webhook a new token. Its old address stops working at once, since
 * Rust is told the hooks again.
 */
export async function rotateHook(
  workflowId: string,
  name: string
): Promise<void> {
  await changeWorkflow(workflowId, (workflow) => ({
    ...workflow,
    triggers: workflow.triggers.map((trigger) =>
      trigger.type === "webhook" && trigger.name === name
        ? { ...trigger, token: makeHookToken() }
        : trigger
    ),
  }))
}
