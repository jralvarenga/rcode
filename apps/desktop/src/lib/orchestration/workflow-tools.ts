import { z } from "zod"

import { clip } from "@/lib/chat/delegates"
import { fetchBranches } from "@/lib/chat/workspaces"
import {
  chooseAccess,
  chooseModel,
  lowestAccess,
} from "@/lib/orchestration/targets"
import {
  type AgentTool,
  access,
  type Caller,
  chooseFolder,
  id,
  project,
  projectOf,
  refuseUnasked,
  target,
  text,
  title,
  tool,
} from "@/lib/orchestration/tool"
import {
  checkSteps,
  describeTrigger,
  usesInput,
} from "@/lib/workflows/definition"
import { describeRun } from "@/lib/workflows/describe"
import { currentStep } from "@/lib/workflows/engine"
import {
  armTrigger,
  cancelWorkflowRun,
  deleteWorkflow,
  runWorkflow,
} from "@/lib/workflows/runner"
import { SCRIPT_API, SCRIPT_TEMPLATE } from "@/lib/workflows/script/api"
import {
  addWorkflow,
  changeWorkflow,
  getRun,
  getWorkflow,
  useWorkflowStore,
} from "@/lib/workflows/store"
import { makeHookToken } from "@/lib/workflows/webhook"
import { scheduleSchema } from "@/models/orchestration"
import {
  HOOK_NAME,
  MAX_RETRIES,
  MAX_SOURCE,
  MAX_STEPS,
  type Workflow,
  type WorkflowRun,
  type WorkflowStep,
  type WorkflowTrigger,
  webhookFilterSchema,
} from "@/models/workflow"

const MAX_WORKFLOWS = 50
const MAX_TRIGGERS = 5
const MAX_LISTED_RUNS = 20
/** Where a webhook's address is, since no agent ever gets it. */
const HOOK_ADDRESS_NOTE =
  "Each webhook's address is on the workflow's page in rcode, where only the person can copy it."
/** The parts of a request a key or a filter can read. */
const REQUEST_PLACE = /^(?:input|(?:body|headers|query)(?:\.[^\s{}.]+)*)$/

const stepId = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "Use lowercase letters, digits and -")
  .describe("Short and unique, such as `review`. Later steps use it.")
const stepTitle = title.describe("A few words the person sees.")
const retries = z
  .number()
  .int()
  .min(0)
  .max(MAX_RETRIES)
  .default(0)
  .describe(
    "New tries after a failure or a restart, 5, 20 and 80 minutes apart. Only for what is safe to do twice. With 0 the run pauses for the person."
  )

const stepInput = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("agent"),
    id: stepId,
    title: stepTitle,
    prompt: text.describe(
      "The whole brief. Its agent sees nothing else: `{{steps.<id>}}` brings in what an earlier step answered, and `{{input}}` what the run was started with."
    ),
    target: target.optional(),
    access: access
      .optional()
      .describe("What it may do without asking. Never more than you."),
    retries,
  }),
  z.object({
    kind: z.literal("script"),
    id: stepId,
    title: stepTitle,
    script: z
      .string()
      .describe(
        "The name or id of a script saved in the project. It has two minutes."
      ),
    retries,
  }),
  z.object({
    kind: z.literal("approval"),
    id: stepId,
    title: stepTitle.describe("The question, such as “Publish the release?”"),
    message: z
      .string()
      .trim()
      .max(20_000)
      .optional()
      .describe(
        "What the person has to know to decide, in Markdown. `{{steps.<id>}}` works here too."
      ),
  }),
  z.object({
    kind: z.literal("wait"),
    id: stepId,
    title: stepTitle,
    minutes: z
      .number()
      .min(1)
      .max(60 * 24 * 30),
  }),
])

const triggerInput = z.discriminatedUnion("type", [
  z.object({ type: z.literal("schedule"), schedule: scheduleSchema }),
  z
    .object({ type: z.literal("pullRequest") })
    .describe(
      "Each pull request opened on GitHub from now on, not from a fork. `{{input}}` is its link."
    ),
  z
    .object({
      type: z.literal("webhook"),
      name: z
        .string()
        .regex(HOOK_NAME, "Use lowercase letters, digits and -")
        .describe(
          "Short and unique in the workflow, such as `deploy`. Keep it when you change the workflow, or its address changes."
        ),
      key: z
        .string()
        .trim()
        .max(200)
        .optional()
        .describe(
          "Which requests are the same delivery, such as `{{body.delivery.id}}`, so a sender that tries again starts one run. Without it, the sender's own delivery header does."
        ),
      filters: z
        .array(webhookFilterSchema)
        .max(10)
        .optional()
        .describe(
          "Tests every request must pass to start a run, such as `{ path: 'headers.x-github-event', op: 'equals', value: 'push' }`. `op` is equals, notEquals, startsWith, in (a list of values) or exists (no value). A path with `[]`, such as `body.commits[].id`, reads each item of a list."
        ),
    })
    .describe(
      "Each request to the workflow's own webhook address, by GET, POST, PUT or PATCH. `{{input}}` is the request: method, query, headers and body, with credentials left out of all but a JSON or plain body. `{{body.<path>}}`, `{{headers.<name>}}` and `{{query.<name>}}` bring in one value. The address is on the workflow's page in rcode: you never see it."
    ),
])

/** The tools for workflows (FR-OR-8). Approving is only for the person. */
export const workflowTools: readonly AgentTool[] = [
  tool({
    name: "save_workflow",
    description:
      "Saves a durable workflow as ordered steps or an async TypeScript script. Read workflow_script_api and use check_workflow_script for TypeScript. Only when the person asks. With workflowId, edits apply to future runs. For a single prompt on a timer, use schedule_task.",
    schema: z.object({
      workflowId: id.optional(),
      title: title.optional(),
      steps: z.array(stepInput).min(1).max(MAX_STEPS).optional(),
      source: z
        .string()
        .min(1)
        .max(MAX_SOURCE)
        .optional()
        .describe(
          "TypeScript with an export default defineWorkflow(async (workflow) => { ... }). Give source or steps."
        ),
      webhookPaths: z
        .array(z.string().max(200).regex(REQUEST_PLACE))
        .max(20)
        .optional()
        .describe(
          "Request paths to keep for a script, in addition to its redacted request input."
        ),
      triggers: z
        .array(triggerInput)
        .max(MAX_TRIGGERS)
        .optional()
        .describe(
          "What starts it while rcode is open or its server runs. Without any, only the person or run_workflow does."
        ),
      project: project.optional(),
      workspace: z
        .enum(["checkout", "worktree"])
        .optional()
        .describe(
          "`worktree` gives each run a new one that its steps share, right when agents edit. `checkout` is the project's folder, the default."
        ),
      enabled: z
        .boolean()
        .optional()
        .describe("False keeps its triggers from starting it."),
    }),
    run: async (input, caller) => {
      refuseUnasked(caller)
      const { chat, own } = caller
      const before = input.workflowId
        ? findWorkflow(input.workflowId)
        : undefined
      const { workflows } = useWorkflowStore.getState()
      if (!before && workflows.length >= MAX_WORKFLOWS) {
        throw new Error(`There are ${MAX_WORKFLOWS} already. Delete one first.`)
      }
      const name = input.title ?? before?.title
      const folder =
        input.project || !before
          ? chooseFolder(input.project, chat)
          : before.folder
      if (input.source && input.steps) {
        throw new Error("Give either source or steps.")
      }
      if (before && folder !== before.folder && !input.steps && !input.source) {
        throw new Error(
          "Give its definition too when you move it to a project."
        )
      }
      const source =
        input.source ?? (input.steps ? undefined : before?.script?.source)
      if (!source && input.webhookPaths)
        throw new Error("Webhook paths require a TypeScript workflow.")
      if (input.source) {
        const { compileWorkflow } = await import(
          "@/lib/workflows/script/compile"
        )
        compileWorkflow(input.source)
      }
      const steps = source
        ? []
        : input.steps
          ? await Promise.all(
              input.steps.map((step) => toStep(step, folder, caller))
            )
          : before?.steps
      if (!name || !steps) {
        throw new Error(
          "A new workflow needs a title and steps or TypeScript source."
        )
      }
      const workspace = input.workspace ?? before?.workspace ?? "checkout"
      checkSteps(steps, workspace)
      const isEnabled = input.enabled ?? before?.isEnabled ?? true
      // Turning one off is fine for anyone, but nothing else along with it.
      const { workflowId: _, enabled, ...changes } = input
      const onlyTurnsOff =
        before && enabled === false && !Object.values(changes).some(Boolean)
      if (!onlyTurnsOff) checkAccess(steps, own.access)
      const script = source
        ? {
            source,
            model: before?.script?.model ?? own.model,
            effort: before?.script ? before.script.effort : own.effort,
            access:
              onlyTurnsOff && before.script
                ? before.script.access
                : input.source
                  ? own.access
                  : lowestAccess(
                      before?.script?.access ?? own.access,
                      own.access
                    ),
            webhookPaths: input.webhookPaths ?? before?.script?.webhookPaths,
          }
        : undefined
      if (workspace === "worktree") await checkRepository(folder)
      const wanted = (current: Workflow | undefined) =>
        input.triggers
          ? toTriggers(input.triggers, current)
          : (current?.triggers ?? [])
      if (
        !folder &&
        wanted(before).some(({ type }) => type === "pullRequest")
      ) {
        throw new Error("Pull requests need a project to look in.")
      }
      const isRearmed =
        isEnabled &&
        (!before?.isEnabled ||
          input.triggers !== undefined ||
          folder !== before.folder)
      const toSaved = (current: Workflow | undefined) =>
        isRearmed ? wanted(current).map(armTrigger) : wanted(current)
      const triggers = toSaved(before)
      if (isEnabled && input.triggers) checkTriggers(triggers)
      const change = {
        title: name,
        steps,
        script,
        folder,
        workspace,
        isEnabled,
      }
      if (!before) {
        const workflow: Workflow = {
          ...change,
          triggers,
          id: crypto.randomUUID(),
          createdAt: Date.now(),
        }
        await addWorkflow(workflow)
        return describeWorkflow(workflow)
      }
      const saved = await changeWorkflow(before.id, (now) => {
        if (onlyTurnsOff) return { ...now, isEnabled: false }
        if (now.steps !== before.steps || now.script !== before.script) {
          throw new Error(
            "The workflow definition changed meanwhile. Read it again before saving."
          )
        }
        return {
          ...now,
          ...change,
          // A trigger can have gone on, or a webhook changed its address, while
          // this was worked out.
          triggers: toSaved(now),
        }
      })
      if (!saved) throw new Error("It was deleted meanwhile.")
      return describeWorkflow(saved)
    },
  }),
  tool({
    name: "workflow_script_api",
    description:
      "Reads the TypeScript workflow API declarations and authoring rules.",
    isReadOnly: true,
    schema: z.object({}),
    run: async () => ({
      declarations: SCRIPT_API,
      example: SCRIPT_TEMPLATE,
      rules: [
        "Await every call. Use stable names unique within a run, including in loops.",
        "Use parallel with a callback that returns a tuple of call promises. Its results advance together in registration order.",
        "Return JSON values. A pure step takes a synchronous callback and cannot make workflow calls.",
        "Imports and ambient access are unavailable. Use workflow.now and workflow.random() for deterministic time and randomness.",
        "An agent defaults to Ask access. A project script at limited access asks the person to approve its exact command. In a `worktree` run it can't come before the first agent, which makes the worktree.",
        "Webhook input and declared webhook paths contain redacted request text. Pass request values in agent data. rcode frames that data and rejects unchanged request text in agent instructions, titles and schemas, unless the script's own source has that text word for word. Put transformed request values in data too.",
      ],
    }),
  }),
  tool({
    name: "check_workflow_script",
    description:
      "Checks TypeScript workflow syntax and types without running it. See workflow_script_api.",
    isReadOnly: true,
    schema: z.object({ source: z.string().min(1).max(MAX_SOURCE) }),
    run: async ({ source }) => {
      const { compileWorkflow } = await import("@/lib/workflows/script/compile")
      compileWorkflow(source)
      return { valid: true }
    },
  }),
  tool({
    name: "list_workflows",
    description:
      "Lists the workflows with their steps and what starts them, and their latest runs.",
    isReadOnly: true,
    schema: z.object({}),
    run: async () => {
      const { workflows, runs } = useWorkflowStore.getState()
      return {
        workflows: workflows.map(describeWorkflow),
        runs: runs
          .toSorted((a, b) => b.startedAt - a.startedAt)
          .slice(0, MAX_LISTED_RUNS)
          .map(summarizeRun),
      }
    },
  }),
  tool({
    name: "run_workflow",
    description:
      "Starts a workflow now. Only when the person asks. It goes on by itself, so don't wait for it: read_workflow_run says how it stands.",
    schema: z.object({
      workflowId: id,
      input: text.optional().describe("What its `{{input}}` stands for."),
      requestId: id
        .optional()
        .describe("A key of yours, so calling again doesn't start it twice."),
    }),
    run: async ({ workflowId, input, requestId }, caller) => {
      refuseUnasked(caller)
      const workflow = findWorkflow(workflowId)
      checkAccess(workflow.steps, caller.own.access)
      if (!workflow.script && usesInput(workflow) && !input) {
        throw new Error("Its steps use {{input}}, so give an `input`.")
      }
      const run = await runWorkflow(workflowId, {
        origin: "agent",
        key: requestId && `request:${caller.chat.id}:${requestId}`,
        input,
        access:
          workflow.script &&
          lowestAccess(workflow.script.access, caller.own.access),
      })
      return summarizeRun(run)
    },
  }),
  tool({
    name: "read_workflow_run",
    description:
      "Reads how a run stands, with what each of its steps ended with.",
    isReadOnly: true,
    schema: z.object({ runId: id }),
    run: async ({ runId }) => {
      const run = findRun(runId)
      return {
        ...summarizeRun(run),
        input: run.input,
        worktree: run.worktree,
        branch: run.branch,
        scriptResult: run.script?.result,
        scriptError: run.script?.error,
        steps: run.steps.map(({ id, kind, title }, index) => {
          const state = run.states[index]
          return {
            id,
            kind,
            title,
            status: state?.status,
            attempts: state?.attempts || undefined,
            chatId: state?.chatId,
            result: state?.output && clip(state.output, 4000),
            error: state?.error,
          }
        }),
      }
    },
  }),
  tool({
    name: "cancel_workflow_run",
    description:
      "Ends a run for good and stops its agent. Only when the person asks. What it changed so far stays.",
    schema: z.object({ runId: id }),
    run: async ({ runId }, caller) => {
      refuseUnasked(caller)
      findRun(runId)
      await cancelWorkflowRun(runId)
      return summarizeRun(findRun(runId))
    },
  }),
  tool({
    name: "delete_workflow",
    description:
      "Deletes a workflow for good and calls off its runs. Only when the person asks.",
    schema: z.object({ workflowId: id }),
    run: async ({ workflowId }, caller) => {
      refuseUnasked(caller)
      const { title } = findWorkflow(workflowId)
      await deleteWorkflow(workflowId)
      return { deleted: title }
    },
  }),
]

async function toStep(
  step: z.output<typeof stepInput>,
  folder: string | undefined,
  { own }: Caller
): Promise<WorkflowStep> {
  const { id, title } = step
  switch (step.kind) {
    case "agent": {
      const { prompt, retries } = step
      return {
        ...(await chooseModel(step.target ?? {}, own)),
        kind: "agent",
        id,
        title,
        prompt,
        access: chooseAccess(step.access, own.access),
        retries,
      }
    }
    case "script": {
      const found = projectOf(folder)
      const name = step.script.trim().toLowerCase()
      const scripts = found?.scripts ?? []
      const script = scripts.find(
        (script) =>
          script.id === step.script || script.name.toLowerCase() === name
      )
      if (!found || !script) {
        const names = scripts.map(({ name }) => name).join(", ")
        throw new Error(
          `The project has no script ${JSON.stringify(step.script)}. It has: ${names || "none"}.`
        )
      }
      return {
        kind: "script",
        id,
        title,
        projectId: found.id,
        scriptId: script.id,
        retries: step.retries,
      }
    }
    default:
      return step
  }
}

/**
 * Nobody gets more done through a workflow than they could themselves. A
 * script runs without asking, so with less than full access the person
 * approves it right before, for that one time.
 */
function checkAccess(
  steps: readonly WorkflowStep[],
  own: Caller["own"]["access"]
): void {
  for (const [index, step] of steps.entries()) {
    if (step.kind === "agent") chooseAccess(step.access, own)
    if (step.kind !== "script" || own === "full") continue
    if (steps[index - 1]?.kind !== "approval") {
      throw new Error(
        `You have ${JSON.stringify(own)} access, so the script ${JSON.stringify(step.id)} needs an approval step right before it.`
      )
    }
    if (step.retries > 0) {
      throw new Error(
        `You have ${JSON.stringify(own)} access, so the script ${JSON.stringify(step.id)} can't have retries: an approval is for one run of it.`
      )
    }
  }
}

async function checkRepository(folder: string | undefined): Promise<void> {
  const branches = folder && (await fetchBranches(folder).catch(() => null))
  if (!branches) {
    throw new Error("Git doesn't track this folder, so use `checkout`.")
  }
}

/**
 * The triggers an agent gave, with a token for each webhook. One with the name
 * of one before keeps its token, so its address doesn't change.
 */
export function toTriggers(
  given: readonly z.output<typeof triggerInput>[],
  before: Pick<Workflow, "triggers"> | undefined
): WorkflowTrigger[] {
  const tokens = new Map(
    (before?.triggers ?? []).flatMap((trigger) =>
      trigger.type === "webhook" ? [[trigger.name, trigger.token]] : []
    )
  )
  const names = new Set<string>()
  return given.map((trigger) => {
    if (trigger.type !== "webhook") return trigger
    if (names.has(trigger.name)) {
      throw new Error(`Two webhooks are named ${JSON.stringify(trigger.name)}.`)
    }
    names.add(trigger.name)
    checkRequestPlaces(trigger)
    const { key, filters } = trigger
    return {
      type: "webhook",
      name: trigger.name,
      token: tokens.get(trigger.name) ?? makeHookToken(),
      ...(key ? { key } : {}),
      ...(filters?.length ? { filters } : {}),
    }
  })
}

function checkRequestPlaces({
  name,
  key,
  filters,
}: Pick<
  Extract<z.output<typeof triggerInput>, { type: "webhook" }>,
  "name" | "key" | "filters"
>): void {
  const places = [
    ...[...(key ?? "").matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)].map(
      ([, place]) => place ?? ""
    ),
    ...(filters ?? []).map(({ path }) => path),
  ]
  const wrong = places.find((place) => !REQUEST_PLACE.test(place))
  if (wrong !== undefined) {
    throw new Error(
      `The webhook ${JSON.stringify(name)} reads ${JSON.stringify(wrong)}. Use input, body.<path>, headers.<name> or query.<name>.`
    )
  }
}

function checkTriggers(triggers: readonly WorkflowTrigger[]): void {
  for (const trigger of triggers) {
    if (trigger.type === "schedule" && trigger.nextRunAt === undefined) {
      throw new Error("That time has passed.")
    }
  }
}

function findWorkflow(id: string): Workflow {
  const workflow = getWorkflow(id)
  if (!workflow) throw new Error("There is no workflow with that id.")
  return workflow
}

function findRun(id: string): WorkflowRun {
  const run = getRun(id)
  if (!run) throw new Error("There is no workflow run with that id.")
  return run
}

function describeWorkflow(workflow: Workflow): Record<string, unknown> {
  const { id, title, folder, workspace, isEnabled, steps, triggers } = workflow
  return {
    workflowId: id,
    title,
    project: projectOf(folder)?.name ?? folder,
    workspace,
    enabled: isEnabled,
    startsOn: triggers.map(describeTrigger),
    webhooks: triggers.some(({ type }) => type === "webhook")
      ? HOOK_ADDRESS_NOTE
      : undefined,
    needsInput: !workflow.script && usesInput(workflow),
    source: workflow.script?.source,
    webhookPaths: workflow.script?.webhookPaths,
    access: workflow.script?.access,
    steps: steps.map((step) =>
      step.kind === "agent"
        ? {
            ...step,
            prompt: clip(step.prompt, 1000),
            model: step.model.cliId,
            provider: step.model.agent,
          }
        : step
    ),
  }
}

function summarizeRun(run: WorkflowRun): Record<string, unknown> {
  const { id, workflowId, title, status, startedAt, endedAt } = run
  const at = status === "completed" ? undefined : currentStep(run)
  return {
    runId: id,
    workflowId,
    title,
    status,
    now: describeRun(run),
    step: at?.step.id,
    error: run.script?.error ?? at?.state.error,
    startedAt: new Date(startedAt).toISOString(),
    endedAt: endedAt && new Date(endedAt).toISOString(),
  }
}
