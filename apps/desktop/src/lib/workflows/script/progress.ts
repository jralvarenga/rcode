import { errorMessage } from "@/lib/errors"
import { beginStep, completeStep, stepAt } from "@/lib/workflows/engine"
import { batchResults, planBatch } from "@/lib/workflows/script/calls"
import { replayScript } from "@/lib/workflows/script/sandbox"
import type { WorkflowRun } from "@/models/workflow"

/**
 * Whether replaying can change anything. While the last batch only waits for
 * agents, scripts, people or time, it can't, and a chat that streams asks
 * several times a second.
 */
export function canProgress(run: WorkflowRun): boolean {
  const batch = run.script?.batches.at(-1)
  if (!batch || batch.results) return true
  const steps = batch.calls.map(({ name }) => stepAt(run, name))
  return (
    steps.every((at) => !at || at.state.status === "completed") ||
    steps.some(
      (at) => at?.step.kind === "checkpoint" && at.state.status === "pending"
    )
  )
}

/** Advances only the journal. The existing runner owns every external effect. */
export async function progressScript(
  run: WorkflowRun,
  now: number
): Promise<WorkflowRun> {
  const script = run.script
  if (!script || run.status !== "running") return run
  const batch = script.batches.at(-1)
  try {
    const result = await replayScript({
      source: script.source,
      input: run.hook ? run.hook.values.input : run.input,
      webhook: run.hook?.values,
      now: run.startedAt,
      seed: run.id,
      batches: script.batches,
      pure: batch?.calls.flatMap(({ name, kind }) =>
        kind === "step" && stepAt(run, name)?.state.status === "pending"
          ? [name]
          : []
      ),
    })
    if (result.status === "calls") return await planBatch(run, result.calls)
    if (result.status === "done") {
      return {
        ...run,
        status: "completed",
        endedAt: now,
        script: { ...script, result: result.result },
      }
    }
    if (!batch)
      throw new Error("Workflow journal is missing its current batch.")
    let next = run
    for (const call of batch.calls) {
      const at = stepAt(next, call.name)
      if (at?.step.kind !== "checkpoint" || at.state.status !== "pending")
        continue
      const value = result.pure[call.name]
      if (call.kind === "step" && value === undefined) continue
      next = completeStep(
        beginStep(next, call.name, now),
        call.name,
        value ?? at.step.title,
        now
      )
      if (call.kind === "title") next = { ...next, title: at.step.title }
      if (call.kind === "stop") {
        return {
          ...next,
          status: "stopped",
          endedAt: now,
          script: { ...script, stopped: true },
        }
      }
    }
    const results = batchResults(next, batch)
    if (!results) return next
    return {
      ...next,
      script: {
        ...script,
        batches: script.batches.with(-1, { ...batch, results }),
      },
    }
  } catch (error) {
    // A guest error can pause a run before it ever produces its first call.
    return {
      ...run,
      status: "paused",
      script: { ...script, error: errorMessage(error) },
    }
  }
}
