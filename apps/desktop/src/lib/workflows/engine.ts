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
}

export function createRun(
  { id: workflowId, title, steps, folder, workspace }: Workflow,
  { now, title: subject, ...start }: Start
): WorkflowRun {
  return {
    ...start,
    workflowId,
    title: subject ? `${title}: ${subject}` : title,
    steps,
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

/** The step a run is at: the first one that isn't done. */
export function currentStep(run: WorkflowRun): CurrentStep | undefined {
  const index = run.states.findIndex(({ status }) => status !== "completed")
  const step = run.steps[index]
  const state = run.states[index]
  return step && state ? { index, step, state } : undefined
}

/** Whether a run can't go on without the person. */
export function needsPerson(run: WorkflowRun): boolean {
  if (run.status === "paused") return true
  const at = currentStep(run)
  return (
    run.status === "running" &&
    at?.step.kind === "approval" &&
    at.state.status === "waiting"
  )
}

/**
 * Whether a run goes on in a moment, or as soon as the person approves. Its
 * agents and scripts count by themselves. Waits and new tries are saved, and
 * go on when rcode opens again.
 */
export function holdsOpen(run: WorkflowRun): boolean {
  const at = currentStep(run)
  if (run.status !== "running" || !at) return false
  return at.state.status === "pending" || needsPerson(run)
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
  const at = currentStep(run)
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
  const active = own.filter(
    (run) => run.status !== "queued" && (!isEnded(run) || isAtWork(run))
  )
  return active.length < MAX_ACTIVE[next.workspace] ? next : undefined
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
  const step = currentStep(run)?.step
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
  return currentStep(next)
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
  const step = currentStep(run)?.step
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
  if (run.status !== "running" || needsPerson(run)) return run
  return { ...run, status: "paused" }
}

/** Goes on after an approval, or ends the run when it was turned down. */
export function answerApproval(
  run: WorkflowRun,
  stepId: string,
  { isApproved, note }: { isApproved: boolean; note: string },
  now: number
): WorkflowRun {
  const at = currentStep(run)
  if (at?.step.kind !== "approval" || run.status !== "running") return run
  const said = note.trim()
  if (isApproved) {
    const output = said ? `Approved: ${said}` : "Approved"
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
