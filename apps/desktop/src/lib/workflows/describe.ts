import type { PendingNotice } from "@/lib/background/work"
import { formatMoment } from "@/lib/orchestration/schedule"
import { describeTrigger } from "@/lib/workflows/definition"
import { currentStep, isEnded, needsPerson } from "@/lib/workflows/engine"
import type { StepState, Workflow, WorkflowRun } from "@/models/workflow"

/** One line on where a run is, or how it ended. */
export function describeRun(run: WorkflowRun): string {
  const at = currentStep(run)
  if (run.status === "queued") return "Waits for another run to end"
  if (run.status === "cancelled") return "Cancelled"
  if (run.status === "stopped") return at?.state.error ?? "Stopped"
  if (run.status === "completed" || !at) {
    const count = run.steps.length
    return `Finished ${count === 1 ? "its step" : `all ${count} steps`}`
  }
  const { step, state, index } = at
  const place = `Step ${index + 1} of ${run.steps.length}`
  if (run.status === "paused") return `${place} · ${pausedLine(state.error)}`
  if (state.status === "failed" && state.wakeAt) {
    return `${place} · ${step.title} · tries again ${formatMoment(state.wakeAt)}`
  }
  if (step.kind === "wait" && state.wakeAt) {
    return `${place} · Waits until ${formatMoment(state.wakeAt)}`
  }
  return `${place} · ${step.title}`
}

function pausedLine(error: string | undefined): string {
  return error?.split("\n")[0] || "Paused"
}

/** A few words on how one step of a run stands. */
export function describeStep(
  run: WorkflowRun,
  { status, attempts, wakeAt }: StepState
): string {
  if (status === "completed") return ""
  if (status === "failed") {
    return wakeAt && run.status === "running"
      ? `Tries again ${formatMoment(wakeAt)}`
      : run.status === "stopped"
        ? "Rejected"
        : "Stopped"
  }
  if (status === "pending" || isEnded(run)) return ""
  if (status === "waiting") {
    return wakeAt ? `Until ${formatMoment(wakeAt)}` : "Waits for you"
  }
  if (run.status === "paused") return "Paused"
  return attempts > 1 ? `Try ${attempts}` : ""
}

export function describeWait(minutes: number): string {
  const [unit, count] =
    minutes % 1440 === 0
      ? ["day", minutes / 1440]
      : minutes % 60 === 0
        ? ["hour", minutes / 60]
        : ["minute", minutes]
  return `Waits ${count} ${unit}${count === 1 ? "" : "s"}`
}

/** One line on what starts a workflow and when it does next. */
export function describeWorkflow(workflow: Workflow): string {
  const { triggers, steps, isEnabled } = workflow
  const count = `${steps.length} ${steps.length === 1 ? "step" : "steps"}`
  if (!triggers.length) return `${count} · Starts when you run it`
  const starts = triggers.map(describeTrigger).join(", ")
  if (!isEnabled) return `${count} · ${starts} · Paused`
  const times = triggers.flatMap((trigger) =>
    trigger.type === "schedule" ? (trigger.nextRunAt ?? []) : []
  )
  const next = times.length ? ` · Next ${formatMoment(Math.min(...times))}` : ""
  return `${count} · ${starts}${next}`
}

const RUN_NOTICE = "workflow:"

/** What a person who closed the window has to know about runs. */
export function runNotices(runs: readonly WorkflowRun[]): PendingNotice[] {
  return runs.filter(needsPerson).flatMap((run) => {
    const at = currentStep(run)
    if (!at) return []
    const { step, state } = at
    return [
      {
        // The desktop side only hands this back when it's clicked.
        chatId: `${RUN_NOTICE}${run.id}`,
        requestId: `${step.id}:${state.attempts}:${run.status}`,
        title: run.title,
        body:
          run.status === "paused"
            ? "The workflow paused and needs you."
            : `Needs your approval: ${step.title}`,
      },
    ]
  })
}

/** Reads which run a notification is about, or nothing for a chat's. */
export function readRunNotice(id: string): string | undefined {
  return id.startsWith(RUN_NOTICE) ? id.slice(RUN_NOTICE.length) : undefined
}

/** Runs in the order they matter: what is over last, the latest first. */
export function groupRuns(runs: readonly WorkflowRun[]): {
  waiting: WorkflowRun[]
  active: WorkflowRun[]
  ended: WorkflowRun[]
} {
  const latest = runs.toSorted((a, b) => b.startedAt - a.startedAt)
  return {
    waiting: latest.filter(needsPerson),
    active: latest.filter((run) => !isEnded(run) && !needsPerson(run)),
    ended: latest
      .filter(isEnded)
      .toSorted((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0)),
  }
}
