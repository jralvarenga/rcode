import type { PendingNotice } from "@/lib/background/work"
import { formatMoment } from "@/lib/orchestration/schedule"
import { describeTrigger } from "@/lib/workflows/definition"
import { currentStep, isEnded, needsPerson } from "@/lib/workflows/engine"
import type { StepState, Workflow, WorkflowRun } from "@/models/workflow"

/** A few words on where a run is, or how it ended. */
export function describeRun(run: WorkflowRun): string {
  const at = currentStep(run)
  if (run.status === "queued") return "Waits for another run"
  if (run.status === "cancelled") return "Cancelled"
  if (run.status === "stopped")
    return run.script?.stopped ? "Stopped" : "Rejected"
  if (run.status === "paused") return "Paused"
  if (run.status === "completed") return "Finished"
  if (!at) return "Running script"
  const { step, state } = at
  if (needsPerson(run)) return "Needs your approval"
  if (state.wakeAt) {
    const what = state.status === "failed" ? "Tries again" : "Waits until"
    return `${what} ${formatMoment(state.wakeAt)}`
  }
  return step.title
}

/** What started a run, in words. */
export function describeOrigin({
  origin,
}: Pick<WorkflowRun, "origin">): string {
  return {
    person: "Started by you",
    agent: "Started by an agent",
    schedule: "Started on schedule",
    pullRequest: "Started by a new pull request",
    webhook: "Started by a webhook",
  }[origin]
}

/**
 * What a run is about, apart from its workflow's name, which its title starts
 * with. Without a subject, it goes by that name.
 */
export function readRunTitle(
  { title }: Pick<WorkflowRun, "title">,
  workflow: Pick<Workflow, "title"> | undefined
): { title: string; workflow?: string } {
  const prefix = workflow && `${workflow.title}: `
  return prefix && title.startsWith(prefix) && title.length > prefix.length
    ? { title: title.slice(prefix.length), workflow: workflow.title }
    : { title }
}

/** What a workflow's or a run's tab is called. */
export function workflowTabTitle(
  tab:
    | { kind: "workflow"; workflowId: string }
    | { kind: "run"; runId: string },
  workflows: readonly Workflow[],
  runs: readonly WorkflowRun[]
): string {
  if (tab.kind === "workflow") {
    return (
      workflows.find(({ id }) => id === tab.workflowId)?.title ?? "Workflow"
    )
  }
  const run = runs.find(({ id }) => id === tab.runId)
  if (!run) return "Run"
  const workflow = workflows.find(({ id }) => id === run.workflowId)
  return readRunTitle(run, workflow).title
}

/** The first line of a result as plain words, to know it before opening it. */
export function firstLine(text: string): string {
  return (
    text
      .split("\n")
      .map((line) =>
        line.replace(/^\s*(?:[-+*]|\d+[.)]|#+|>)\s+|\*\*|[`]/g, "").trim()
      )
      .find(Boolean) ?? ""
  )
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
export function describeWorkflow({ triggers, isEnabled }: Workflow): string {
  if (!triggers.length) return "Starts when you run it"
  const starts = triggers.map(describeTrigger).join(", ")
  if (!isEnabled) return `Paused · ${starts}`
  const times = triggers.flatMap((trigger) =>
    trigger.type === "schedule" ? (trigger.nextRunAt ?? []) : []
  )
  return times.length
    ? `${starts} · Next ${formatMoment(Math.min(...times))}`
    : starts
}

const RUN_NOTICE = "workflow:"

/** What a person who closed the window has to know about runs. */
export function runNotices(runs: readonly WorkflowRun[]): PendingNotice[] {
  return runs.filter(needsPerson).flatMap((run) => {
    const at = currentStep(run)
    return [
      {
        // The desktop side only hands this back when it's clicked.
        chatId: `${RUN_NOTICE}${run.id}`,
        requestId: `${at?.step.id ?? "script"}:${at?.state.attempts ?? 0}:${run.status}`,
        title: run.title,
        body:
          run.status === "paused"
            ? "The workflow paused and needs you."
            : `Needs your approval: ${at?.step.title ?? run.title}`,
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
