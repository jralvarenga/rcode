import { toast } from "@repo/ui/components/toast"
import { z } from "zod"
import { create } from "zustand"
import { callDesktop } from "@/lib/desktop"
import { showError } from "@/lib/errors"
import { Channel } from "@/lib/host/channel"
import {
  type MergeScope,
  type MergeStep,
  mergeOutcome,
  type RebaseScope,
  rebaseOutcome,
  rebaseStatuses,
  runMerge,
  type StackAction,
  type StepStatus,
} from "@/lib/pull-requests/stack-actions"
import { queryClient } from "@/lib/query-client"
import type { MergeMethod } from "@/models/pull-request"
import {
  type RebaseProgress,
  type RebaseReport,
  rebaseProgressSchema,
  rebaseReportSchema,
  type StackPlan,
  stackPlanSchema,
} from "@/models/pull-request-stack"

export interface StackRun {
  /** The pull request it was started from. */
  url: string
  action: StackAction
  /** What the person confirmed, kept while it runs. */
  plan: StackPlan
  statuses: Record<number, StepStatus>
  /** What the rebase is doing as a whole: fetching, pushing. */
  phase: RebaseProgress["status"] | null
  isDone: boolean
}

interface StackState {
  /** The dialog, while it's open. */
  open: { url: string; action: StackAction } | undefined
  /** The one action that runs or ran last, kept after the dialog closes. */
  run: StackRun | undefined
}

/** Stack actions, outside React, so closing the dialog never stops one. */
export const useStackActions = create<StackState>()(() => ({
  open: undefined,
  run: undefined,
}))

export function openStackDialog(url: string, action: StackAction): void {
  useStackActions.setState(({ run }) => ({
    open: { url, action },
    // A finished one said how it went in a toast, so the next one starts anew.
    run: run && !run.isDone ? run : undefined,
  }))
}

export function closeStackDialog(): void {
  useStackActions.setState({ open: undefined })
}

export function isStackBusy(): boolean {
  const { run } = useStackActions.getState()
  return run !== undefined && !run.isDone
}

export function stackPlanOptions(url: string) {
  return {
    queryKey: ["pull-request-stack-plan", url],
    queryFn: () =>
      callDesktop("pull_request_stack_plan", { url }, stackPlanSchema),
    // What the person confirms must be what GitHub has now.
    staleTime: 0,
    gcTime: 60_000,
    meta: { errorTitle: "Couldn’t read the stack" },
  }
}

function setStatus(number: number, status: StepStatus): void {
  useStackActions.setState(({ run }) =>
    run
      ? { run: { ...run, statuses: { ...run.statuses, [number]: status } } }
      : {}
  )
}

function start(
  url: string,
  action: StackAction,
  plan: StackPlan,
  numbers: number[]
): void {
  useStackActions.setState({
    run: {
      url,
      action,
      plan,
      statuses: Object.fromEntries(numbers.map((n) => [n, "waiting"])),
      phase: null,
      isDone: false,
    },
  })
}

function finish(): void {
  useStackActions.setState(({ run }) =>
    run ? { run: { ...run, phase: null, isDone: true } } : {}
  )
}

/** Merges the stack through `url`, as `scope` says, base first. */
export async function mergeStack(
  url: string,
  plan: StackPlan,
  scope: MergeScope,
  method: MergeMethod,
  bypass: boolean
): Promise<void> {
  if (isStackBusy() || scope.blocker) return
  start(
    url,
    "merge",
    plan,
    scope.steps.map(({ number }) => number)
  )
  const result = await runMerge({
    scope,
    method,
    bypass,
    mergeOne: async (step: MergeStep) => {
      await callDesktop(
        "pull_request_stack_merge",
        { url: step.url, method, commit: step.commit, bypass, base: step.base },
        z.null()
      )
    },
    mergeNative: (target) =>
      callDesktop(
        "pull_request_stack_merge_native",
        {
          url: target.url,
          method,
          heads: scope.steps.map(({ number, commit }) => ({ number, commit })),
          bypass,
        },
        z.boolean()
      ),
    onStatus: setStatus,
  })
  finish()
  const outcome = mergeOutcome(result, scope.trunk)
  if (outcome.isError) {
    showError(outcome.description, outcome.title)
  } else {
    toast.success(outcome.title, { description: outcome.description })
  }
  await refresh(plan)
}

/** Rebases every branch of the stack onto the one below it. */
export async function rebaseStack(
  url: string,
  plan: StackPlan,
  scope: RebaseScope
): Promise<void> {
  if (isStackBusy() || scope.blocker) return
  start(
    url,
    "rebase",
    plan,
    scope.steps.map(({ number }) => number)
  )
  const progress = new Channel<unknown>((message) => {
    const parsed = rebaseProgressSchema.safeParse(message)
    if (!parsed.success) return
    const { number, status } = parsed.data
    if (number === null) {
      useStackActions.setState(({ run }) =>
        run ? { run: { ...run, phase: status } } : {}
      )
      return
    }
    const next: Partial<Record<RebaseProgress["status"], StepStatus>> = {
      rebasing: "working",
      retargeting: "working",
      unchanged: "unchanged",
      pushed: "done",
      retargeted: "done",
    }
    const step = next[status]
    if (step) setStatus(number, step)
  })
  let report: RebaseReport
  try {
    report = await callDesktop(
      "pull_request_stack_rebase",
      {
        url,
        heads: scope.steps.map(({ number, commit }) => ({ number, commit })),
        progress,
      },
      rebaseReportSchema
    )
  } catch (error) {
    for (const { number } of scope.steps) setStatus(number, "skipped")
    finish()
    showError(error, "Couldn’t rebase the stack")
    await refresh(plan)
    return
  }
  for (const [number, status] of rebaseStatuses(report, scope.steps)) {
    setStatus(number, status)
  }
  finish()
  const outcome = rebaseOutcome(report)
  if (outcome.isError) {
    showError(outcome.description, outcome.title)
  } else {
    toast.success(outcome.title, { description: outcome.description })
  }
  await refresh(plan)
}

/** Reads again everything that shows the stack's pull requests. */
async function refresh(plan: StackPlan): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ["pull-request-inbox"] }),
    queryClient.invalidateQueries({ queryKey: ["pull-request-stack-plan"] }),
    ...plan.members.flatMap(({ url }) => [
      queryClient.invalidateQueries({ queryKey: ["pull-request-detail", url] }),
      queryClient.invalidateQueries({
        queryKey: ["pull-request-preview", url],
      }),
    ]),
  ])
}
