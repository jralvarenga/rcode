import { z } from "zod"
import { create } from "zustand"

import { callDesktop } from "@/lib/desktop"
import { isEnded, unfinishedSteps } from "@/lib/workflows/engine"
import {
  type Workflow,
  type WorkflowRun,
  workflowRunSchema,
  workflowSchema,
} from "@/models/workflow"

/** How many runs that are over each workflow keeps. */
const ENDED_KEPT = 30
/**
 * Runs a webhook started are kept a day besides, so a sender that delivers
 * again finds the run its key started. Only so many, for a busy hook.
 */
const HOOK_RUNS_KEPT_MS = 24 * 60 * 60_000
const HOOK_RUNS_KEPT = 500

type WorkflowStore = {
  /** In the order they were made. */
  workflows: Workflow[]
  /** In the order they started. */
  runs: WorkflowRun[]
  isLoaded: boolean
  /** Whether they couldn't be read, so none runs. */
  isFailed: boolean
  /** Scripts at work, which closing the window must not cut off. */
  working: number
}

export const useWorkflowStore = create<WorkflowStore>()(() => ({
  workflows: [],
  runs: [],
  isLoaded: false,
  isFailed: false,
  working: 0,
}))

const savedSchema = z.object({
  workflows: z.array(z.string()),
  runs: z.array(z.string()),
})

function readRows<T>(rows: readonly string[], schema: z.ZodType<T>): T[] {
  return rows.flatMap((row) => {
    try {
      // One that can't be read stays in the database, not in the way.
      const parsed = schema.safeParse(JSON.parse(row))
      return parsed.success ? [parsed.data] : []
    } catch {
      return []
    }
  })
}

/** What was made or changed while the saved ones loaded is newer. */
function join<T extends { id: string }>(saved: T[], made: T[]): T[] {
  const ids = new Set(made.map(({ id }) => id))
  return [...saved.filter(({ id }) => !ids.has(id)), ...made]
}

export async function loadWorkflows(): Promise<void> {
  try {
    const saved = await callDesktop("load_workflows", {}, savedSchema)
    useWorkflowStore.setState((state) => ({
      workflows: join(
        readRows(saved.workflows, workflowSchema),
        state.workflows
      ),
      runs: join(readRows(saved.runs, workflowRunSchema), state.runs),
      isLoaded: true,
      isFailed: false,
    }))
  } catch (error) {
    useWorkflowStore.setState({ isFailed: true })
    throw error
  }
}

export function getWorkflow(id: string): Workflow | undefined {
  return useWorkflowStore.getState().workflows.find((one) => one.id === id)
}

export function getRun(id: string): WorkflowRun | undefined {
  return useWorkflowStore.getState().runs.find((run) => run.id === id)
}

/** The last change of each workflow and run, which the next one waits for. */
const chains = new Map<string, Promise<unknown>>()

/** Makes changes to one thing happen one after the other. */
function inTurn<T>(id: string, work: () => Promise<T>): Promise<T> {
  const before = chains.get(id) ?? Promise.resolve()
  const next = before.then(work, work)
  const settled = next.catch(() => undefined)
  chains.set(id, settled)
  void settled.then(() => {
    if (chains.get(id) === settled) chains.delete(id)
  })
  return next
}

/** Waits for the changes that are being saved. */
export async function flushWorkflows(): Promise<void> {
  while (chains.size) await Promise.all(chains.values())
}

async function writeWorkflow(workflow: Workflow): Promise<void> {
  const args = { id: workflow.id, data: JSON.stringify(workflow) }
  await callDesktop("save_workflow", args, z.null())
  useWorkflowStore.setState(({ workflows }) => ({
    workflows: workflows.some(({ id }) => id === workflow.id)
      ? workflows.map((other) => (other.id === workflow.id ? workflow : other))
      : [...workflows, workflow],
  }))
}

/** Adds a workflow, once it's saved. */
export function addWorkflow(workflow: Workflow): Promise<void> {
  return inTurn(workflow.id, () => writeWorkflow(workflow))
}

/** Changes a workflow as it is by then. One that was deleted stays deleted. */
export function changeWorkflow(
  id: string,
  change: (workflow: Workflow) => Workflow
): Promise<Workflow | undefined> {
  return inTurn(id, async () => {
    const before = getWorkflow(id)
    if (!before) return undefined
    const next = change(before)
    if (next !== before) await writeWorkflow(next)
    return next
  })
}

async function writeRun(run: WorkflowRun): Promise<void> {
  const { id, workflowId, key } = run
  const args = { id, workflowId, key, data: JSON.stringify(run) }
  await callDesktop("save_workflow_run", args, z.null())
}

export async function addRun(run: WorkflowRun): Promise<void> {
  await writeRun(run)
  useWorkflowStore.setState(({ runs }) => ({ runs: [...runs, run] }))
}

/**
 * Changes a run and shows it once it's saved, so nothing is ever done on a
 * step that a restart wouldn't know about.
 */
export function changeRun(
  id: string,
  change: (run: WorkflowRun) => WorkflowRun
): Promise<WorkflowRun | undefined> {
  return inTurn(id, async () => {
    const before = getRun(id)
    if (!before) return undefined
    const changed = change(before)
    if (changed === before) return before
    const next = { ...changed, updatedAt: Date.now() }
    await writeRun(next)
    useWorkflowStore.setState(({ runs }) => ({
      runs: runs.map((run) => (run.id === id ? next : run)),
    }))
    return next
  })
}

/** Deletes a workflow and its runs for good. The chats they started stay. */
export function removeWorkflow(id: string): Promise<void> {
  return inTurn(id, async () => {
    await callDesktop("delete_workflow", { id }, z.null())
    useWorkflowStore.setState(({ workflows, runs }) => ({
      workflows: workflows.filter((workflow) => workflow.id !== id),
      runs: runs.filter(({ workflowId }) => workflowId !== id),
    }))
  })
}

/** The runs of a workflow that are over and can be forgotten. */
export function oldRuns(
  runs: readonly WorkflowRun[],
  workflowId: string,
  now: number
): WorkflowRun[] {
  let hookRuns = 0
  return runs
    .filter((run) => run.workflowId === workflowId && isEnded(run))
    .toSorted((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))
    .filter((run, index) => {
      if (index < ENDED_KEPT) return false
      const isRecentHook =
        run.origin === "webhook" &&
        now - (run.endedAt ?? 0) < HOOK_RUNS_KEPT_MS &&
        hookRuns < HOOK_RUNS_KEPT
      if (isRecentHook) hookRuns += 1
      return !isRecentHook
    })
}

/** Forgets the oldest runs of a workflow that are over. */
export async function pruneRuns(workflowId: string): Promise<void> {
  const { runs } = useWorkflowStore.getState()
  for (const { id } of oldRuns(runs, workflowId, Date.now())) {
    await callDesktop("delete_workflow_run", { id }, z.null())
    useWorkflowStore.setState(({ runs }) => ({
      runs: runs.filter((run) => run.id !== id),
    }))
  }
}

/** Whether a run that isn't over works in a folder. */
export function isInRun(isInside: (folder: string) => boolean): boolean {
  return useWorkflowStore
    .getState()
    .runs.some((run) => !isEnded(run) && run.worktree && isInside(run.worktree))
}

/** Whether a chat is still doing a step for a workflow. */
export function isInWorkflow(chatId: string): boolean {
  return useWorkflowStore
    .getState()
    .runs.some(
      (run) =>
        !isEnded(run) &&
        unfinishedSteps(run).some(({ state }) => state.chatId === chatId)
    )
}
