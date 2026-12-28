import { z } from "zod"

import { clip } from "@/lib/chat/delegates"
import { fetchBranches } from "@/lib/chat/workspaces"
import { chooseAccess, chooseModel } from "@/lib/orchestration/targets"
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
import {
  addWorkflow,
  changeWorkflow,
  getRun,
  getWorkflow,
  useWorkflowStore,
} from "@/lib/workflows/store"
import { scheduleSchema } from "@/models/orchestration"
import {
  MAX_RETRIES,
  MAX_STEPS,
  type Workflow,
  type WorkflowRun,
  type WorkflowStep,
  type WorkflowTrigger,
} from "@/models/workflow"

const MAX_WORKFLOWS = 50
const MAX_TRIGGERS = 5
const MAX_LISTED_RUNS = 20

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
])

/** The tools for workflows (FR-OR-8). Approving is only for the person. */
export const workflowTools: readonly AgentTool[] = [
  tool({
    name: "save_workflow",
    description:
      "Saves a workflow: steps that run one after the other, each saved so a restart goes on where it was. Steps are agents, scripts saved in the project, approvals of the person and waits. Only when the person asks for one. With `workflowId` it changes one for its next runs, leaving what you don't give as it is. For a single prompt on a timer, use schedule_task.",
    schema: z.object({
      workflowId: id.optional(),
      title: title.optional(),
      steps: z.array(stepInput).min(1).max(MAX_STEPS).optional(),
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
      if (before && folder !== before.folder && !input.steps) {
        throw new Error("Give its steps too when you move it to a project.")
      }
      const steps = input.steps
        ? await Promise.all(
            input.steps.map((step) => toStep(step, folder, caller))
          )
        : before?.steps
      if (!name || !steps) {
        throw new Error("A new one needs a title and steps.")
      }
      const workspace = input.workspace ?? before?.workspace ?? "checkout"
      checkSteps(steps, workspace)
      const isEnabled = input.enabled ?? before?.isEnabled ?? true
      // Turning one off is fine for anyone, but nothing else along with it.
      const { workflowId: _, enabled, ...changes } = input
      const onlyTurnsOff =
        before && enabled === false && !Object.values(changes).some(Boolean)
      if (!onlyTurnsOff) checkAccess(steps, own.access)
      if (workspace === "worktree") await checkRepository(folder)
      const wanted = input.triggers ?? before?.triggers ?? []
      if (!folder && wanted.some(({ type }) => type === "pullRequest")) {
        throw new Error("Pull requests need a project to look in.")
      }
      const isRearmed =
        isEnabled &&
        (!before?.isEnabled ||
          input.triggers !== undefined ||
          folder !== before.folder)
      const triggers = isRearmed ? wanted.map(armTrigger) : wanted
      if (isEnabled && input.triggers) checkTriggers(triggers)
      const change = {
        title: name,
        steps,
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
      const saved = await changeWorkflow(before.id, (now) => ({
        ...now,
        ...change,
        // A trigger can have gone on while this was worked out.
        triggers: isRearmed || input.triggers ? triggers : now.triggers,
      }))
      if (!saved) throw new Error("It was deleted meanwhile.")
      return describeWorkflow(saved)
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
      if (usesInput(workflow) && !input) {
        throw new Error("Its steps use {{input}}, so give an `input`.")
      }
      const run = await runWorkflow(workflowId, {
        origin: "agent",
        key: requestId && `request:${caller.chat.id}:${requestId}`,
        input,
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
    needsInput: usesInput(workflow),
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
    error: at?.state.error,
    startedAt: new Date(startedAt).toISOString(),
    endedAt: endedAt && new Date(endedAt).toISOString(),
  }
}
