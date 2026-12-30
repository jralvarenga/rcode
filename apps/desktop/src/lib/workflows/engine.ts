// How a run goes from one step to the next. Nothing here has an effect, so a
// run can be saved between deciding what comes and doing it. Pausing, trying
// again and the waits between tries follow T3 Code's workflows (MIT).
import type {
  StepState,
  Workflow,
  WorkflowRun,
  WorkflowStep,
} from "@/models/workflow"

const MINUTE_MS = 60_000
/** How long a failed step rests before each new try. */
const RETRY_AFTER_MS = [5, 20, 80].map((minutes) => minutes * MINUTE_MS)
/** Runs of one workflow at once. In the same folder they would collide. */
const MAX_ACTIVE = { checkout: 1, worktree: 3 } as const

interface Start {
  id: string
  key: string
  origin: WorkflowRun["origin"]
  /** What it's about, when its workflow's name doesn't say. */
  title?: string
  input?: string
  /** What a webhook's request brought in. */
  hook?: WorkflowRun["hook"]
  now: number
  access?: NonNullable<Workflow["script"]>["access"]
}

export function createRun(
  { id: workflowId, title, steps, folder, workspace, script }: Workflow,
  { now, title: subject, access, ...start }: Start
): WorkflowRun {
  return {
    ...start,
    workflowId,
    title: subject ? `${title}: ${subject}` : title,
    steps,
    ...(script && {
      script: { ...script, access: access ?? script.access, batches: [] },
    }),
    states: steps.map(() => ({ status: "pending", attempts: 0 })),
    folder,
    workspace,
    status: "queued",
    startedAt: now,
    updatedAt: now,
  }
}

export function isEnded({ status }: Pick<WorkflowRun, "status">): boolean {
  return ["completed", "stopped", "cancelled"].includes(status)
}

export type CurrentStep = {
  index: number
  step: WorkflowStep
  state: StepState
}

/** Finds a saved step, including one alongside another call in a script. */
export function stepAt(run: WorkflowRun, id: string): CurrentStep | undefined {
  const index = run.steps.findIndex((step) => step.id === id)
  const step = run.steps[index]
  const state = run.states[index]
  return step && state ? { index, step, state } : undefined
}

export function unfinishedSteps(run: WorkflowRun): CurrentStep[] {
  return run.steps.flatMap((step, index) => {
    const state = run.states[index]
    return state && state.status !== "completed" ? [{ index, step, state }] : []
  })
}

function approvalStep(run: WorkflowRun): CurrentStep | undefined {
  if (run.status !== "running") return undefined
  return unfinishedSteps(run).find(
    ({ step, state }) => step.kind === "approval" && state.status === "waiting"
  )
}

/** A run's current step for display. Script runs can have several. */
export function currentStep(run: WorkflowRun): CurrentStep | undefined {
  const unfinished = unfinishedSteps(run)
  if (!run.script) return unfinished[0]
  return (
    (run.status === "paused"
      ? unfinished.find(({ state }) => state.status === "failed")
      : approvalStep(run)) ?? unfinished[0]
  )
}

function effectStep(run: WorkflowRun, id: string): CurrentStep | undefined {
  return run.script ? stepAt(run, id) : currentStep(run)
}

export function needsPerson(run: WorkflowRun): boolean {
  return run.status === "paused" || Boolean(approvalStep(run))
}

/** Waits and retries can resume when rcode opens again. */
export function holdsOpen(run: WorkflowRun): boolean {
  if (run.status !== "running") return false
  if (!run.script)
    return currentStep(run)?.state.status === "pending" || needsPerson(run)
  const batch = run.script.batches.at(-1)
  if (!batch || batch.results) return true
  return (
    needsPerson(run) ||
    unfinishedSteps(run).some(
      ({ step, state }) =>
        state.status === "pending" &&
        (step.kind !== "script" ||
          !step.approvalId ||
          stepAt(run, step.approvalId)?.state.status === "completed")
    )
  )
}

/**
 * Changes the step a run is at, unless it went on in the meantime: a late
 * answer or result then changes nothing.
 */
function changeStep(
  run: WorkflowRun,
  stepId: string,
  from: readonly StepState["status"][],
  change: (state: StepState) => StepState
): WorkflowRun {
  const at = effectStep(run, stepId)
  if (isEnded(run) || at?.step.id !== stepId) return run
  if (!from.includes(at.state.status)) return run
  return { ...run, states: run.states.with(at.index, change(at.state)) }
}

/** Lets the runs that wait begin, the oldest first, while there is room. */
export function pickNext(
  runs: readonly WorkflowRun[],
  workflowId: string,
  /** Whether something of a run that is over still works. */
  isAtWork: (run: WorkflowRun) => boolean = () => false
): WorkflowRun | undefined {
  const own = runs.filter((run) => run.workflowId === workflowId)
  const [next] = own
    .filter(({ status }) => status === "queued")
    .toSorted((a, b) => a.startedAt - b.startedAt)
  if (!next) return undefined
  const active = runs.filter(
    (run) => run.status !== "queued" && (!isEnded(run) || isAtWork(run))
  )
  const ownActive = active.filter((run) => run.workflowId === workflowId)
  if (ownActive.length >= MAX_ACTIVE[next.workspace]) return undefined
  const inFolder = next.folder
    ? active.filter(
        (run) => run.folder === next.folder && run.workspace === next.workspace
      )
    : []
  if (
    (next.script || inFolder.some((run) => run.script)) &&
    inFolder.length >= MAX_ACTIVE[next.workspace]
  )
    return undefined
  return next
}

export function startRun(run: WorkflowRun): WorkflowRun {
  return run.status === "queued" ? { ...run, status: "running" } : run
}

/** Notes that a step starts, before anything of it does. */
export function beginStep(
  run: WorkflowRun,
  stepId: string,
  now: number,
  chatId?: string
): WorkflowRun {
  if (run.status !== "running") return run
  const step = effectStep(run, stepId)?.step
  return changeStep(run, stepId, ["pending"], (state) => ({
    status:
      step?.kind === "approval" || step?.kind === "wait"
        ? "waiting"
        : "running",
    attempts: state.attempts + 1,
    startedAt: state.startedAt ?? now,
    chatId: chatId ?? state.chatId,
    wakeAt: step?.kind === "wait" ? now + step.minutes * MINUTE_MS : undefined,
  }))
}

type Place = Pick<WorkflowRun, "worktree" | "branch">

/** Keeps what a step ended with, and ends the run after its last one. */
export function completeStep(
  run: WorkflowRun,
  stepId: string,
  output: string,
  now: number,
  place: Place = {}
): WorkflowRun {
  const next = changeStep(run, stepId, ["running", "waiting"], (state) => ({
    ...state,
    status: "completed",
    output,
    wakeAt: undefined,
    endedAt: now,
  }))
  if (next === run) return run
  const placed = {
    ...next,
    worktree: place.worktree ?? run.worktree,
    branch: place.branch ?? run.branch,
  }
  return next.script || currentStep(next)
    ? placed
    : { ...placed, status: "completed", endedAt: now }
}

interface Failure {
  error: string
  /** What it printed until then. */
  output?: string
  /** Whether another try could help. Not when a person stopped it. */
  canRetry: boolean
  now: number
}

/** Tries a failed step again later when that is safe, or pauses the run. */
export function failStep(
  run: WorkflowRun,
  stepId: string,
  { error, output, canRetry, now }: Failure
): WorkflowRun {
  const step = effectStep(run, stepId)?.step
  const retries = step && "retries" in step ? step.retries : 0
  let wakeAt: number | undefined
  const next = changeStep(run, stepId, ["pending", "running"], (state) => {
    const rest = RETRY_AFTER_MS[state.attempts - 1]
    if (canRetry && state.attempts <= retries && rest) wakeAt = now + rest
    return { ...state, status: "failed", error, output, wakeAt }
  })
  if (next === run) return run
  return wakeAt === undefined ? { ...next, status: "paused" } : next
}

function restart(state: StepState): StepState {
  return {
    ...state,
    status: "pending",
    error: undefined,
    output: undefined,
    wakeAt: undefined,
  }
}

/** Has a failed step begin again. */
export function retryStep(run: WorkflowRun, stepId: string): WorkflowRun {
  return changeStep(run, stepId, ["failed"], restart)
}

/**
 * Goes on where a run paused, with its failed step first. An agent that was
 * stopped along with it is told to go on. A script may still be running.
 */
export function resumeRun(run: WorkflowRun): WorkflowRun {
  if (run.status !== "paused") return run
  if (run.script) {
    const renew = new Set(
      unfinishedSteps(run).flatMap(({ step, state }) =>
        step.kind === "script" && step.approvalId && state.status === "failed"
          ? [step.approvalId]
          : []
      )
    )
    return {
      ...run,
      script: { ...run.script, error: undefined, held: undefined },
      status: "running",
      states: run.states.map((state, index) => {
        const step = run.steps[index]
        return state.status === "failed" ||
          (run.script?.held &&
            step?.kind === "agent" &&
            state.status === "running") ||
          (step && renew.has(step.id))
          ? restart(state)
          : state
      }),
    }
  }
  const at = currentStep(run)
  if (!at) return { ...run, status: "running" }
  const next = changeStep(
    run,
    at.step.id,
    at.step.kind === "agent" ? ["failed", "running"] : ["failed"],
    restart
  )
  return { ...next, status: "running" }
}

/** Holds a run at the step it's at. One waiting for the person already is. */
export function pauseRun(run: WorkflowRun): WorkflowRun {
  if (run.status !== "running") return run
  if (!run.script && needsPerson(run)) return run
  if (
    run.script &&
    needsPerson(run) &&
    !unfinishedSteps(run).some(
      ({ step, state }) => step.kind === "agent" && state.status === "running"
    )
  )
    return run
  return {
    ...run,
    status: "paused",
    ...(run.script && { script: { ...run.script, held: true } }),
  }
}

/** Goes on after an approval, or ends the run when it was turned down. */
export function answerApproval(
  run: WorkflowRun,
  stepId: string,
  {
    isApproved,
    note,
    choice,
  }: { isApproved: boolean; note: string; choice?: string },
  now: number
): WorkflowRun {
  const at = effectStep(run, stepId)
  if (at?.step.kind !== "approval" || run.status !== "running") return run
  const said = note.trim()
  if (isApproved) {
    if (
      at.step.choices &&
      (choice === undefined || !at.step.choices.includes(choice))
    )
      return run
    const output =
      at.step.choices && choice !== undefined
        ? choice
        : said
          ? `Approved: ${said}`
          : "Approved"
    return completeStep(run, stepId, output, now)
  }
  const next = changeStep(run, stepId, ["waiting"], (state) => ({
    ...state,
    status: "failed",
    error: said ? `Rejected: ${said}` : "Rejected",
    endedAt: now,
  }))
  return next === run ? run : { ...next, status: "stopped", endedAt: now }
}

export function cancelRun(run: WorkflowRun, now: number): WorkflowRun {
  return isEnded(run) ? run : { ...run, status: "cancelled", endedAt: now }
}
