// Merging and rebasing a whole stack, after T3 Code's pullRequestStack.ts and
// PullRequestStackMenu.tsx (MIT, Copyright (c) 2025 T3 Tools Inc.).
import type { MergeMethod } from "@/models/pull-request"
import type {
  RebaseReport,
  StackMember,
  StackPlan,
} from "@/models/pull-request-stack"

export type StackAction = "merge" | "rebase"

/** Where one pull request of the stack stands while an action runs. */
export type StepStatus =
  "waiting" | "working" | "done" | "unchanged" | "failed" | "skipped"

export interface MergeStep {
  number: number
  url: string
  title: string
  /** The head the person saw, which is the one merged. */
  commit: string
  /** The base it's moved to before its merge, when that's another. */
  base: string | null
}

export interface MergeScope {
  steps: MergeStep[]
  /** Where every one of them goes. */
  trunk: string
  /** Whether GitHub merges them all in one request, being its own stack. */
  isNative: boolean
  /** Why it can't be merged, when it can't. */
  blocker: string | null
  /** Whether an admin could merge past the rules this account doesn't meet. */
  canBypass: boolean
}

export interface RebaseStep {
  number: number
  title: string
  commit: string
  /** What it's rebased onto: `#12`, or a branch. */
  onto: string
  /** The merged pull request whose commits it leaves behind. */
  pastMerged: number | null
  /** The base it's moved to after the push, when its own was merged. */
  base: string | null
}

export interface RebaseScope {
  steps: RebaseStep[]
  blocker: string | null
}

/** Where the bottom of the stack goes: its base, or past a merged one. */
export function trunkOf(plan: StackPlan): string {
  const root = plan.members[0]
  if (!root) return plan.defaultBranch
  return root.mergedBelow?.baseRef ?? root.baseRef
}

/** The members from the bottom up to `url`, which is what merging it lands. */
export function mergePath(plan: StackPlan, url: string): StackMember[] {
  const byNumber = new Map(
    plan.members.map((member) => [member.number, member])
  )
  let member = plan.members.find((member) => sameUrl(member.url, url))
  const path: StackMember[] = []
  while (member && !path.includes(member)) {
    path.unshift(member)
    member = member.parent === null ? undefined : byNumber.get(member.parent)
  }
  return path
}

/**
 * What merging the stack through `url` does, base first. GitHub's own stack
 * is merged in one request when it holds the same pull requests at the same
 * heads; otherwise each is merged after the one below it.
 */
export function mergeScope(plan: StackPlan, url: string): MergeScope {
  const path = mergePath(plan, url)
  const trunk = trunkOf(plan)
  const steps = path.map((member, index): MergeStep => {
    const movesRoot =
      index === 0 && member.mergedBelow !== null && member.baseRef !== trunk
    return {
      number: member.number,
      url: member.url,
      title: member.title,
      commit: member.headSha,
      base: index > 0 || movesRoot ? trunk : null,
    }
  })
  const native = nativeMatch(plan, path)
  const drafts = path.filter((member) => member.state === "draft")
  const blocker = !path.length
    ? "This pull request isn’t in the stack any more."
    : !plan.canWrite
      ? `You can’t merge into ${plan.repository}.`
      : !plan.methods.length
        ? `${plan.repository} allows no way to merge.`
        : drafts.length
          ? `${numbers(drafts.map(({ number }) => number))} ${drafts.length === 1 ? "is" : "are"} still ${drafts.length === 1 ? "a draft" : "drafts"}.`
          : native === "differs"
            ? "GitHub’s own stack doesn’t match its branches. Merge it on GitHub."
            : null
  return {
    steps,
    trunk,
    isNative: native === "same",
    blocker,
    canBypass: path.some((member) => member.canBypass),
  }
}

/** Whether GitHub's own stack holds the same open layers, at the same heads. */
function nativeMatch(
  plan: StackPlan,
  path: StackMember[]
): "same" | "differs" | "none" {
  const target = path.at(-1)
  const native = plan.native
  if (!native || !target) return "none"
  const position = native.layers.findIndex(
    ({ number }) => number === target.number
  )
  if (position < 0) return "none"
  const open = native.layers
    .slice(0, position + 1)
    .filter(({ state }) => state !== "merged")
  const isSame =
    open.length === path.length &&
    open.every(
      (layer, index) =>
        layer.number === path[index]?.number &&
        layer.headSha !== null &&
        layer.headSha.toLowerCase() === path[index]?.headSha.toLowerCase()
    )
  return isSame ? "same" : "differs"
}

/** What rebasing the whole stack does, each branch onto the one below it. */
export function rebaseScope(plan: StackPlan): RebaseScope {
  const byNumber = new Map(
    plan.members.map((member) => [member.number, member])
  )
  const trunk = trunkOf(plan)
  const steps = plan.members.map((member): RebaseStep => {
    const parent =
      member.parent === null ? undefined : byNumber.get(member.parent)
    const isRoot = !parent
    return {
      number: member.number,
      title: member.title,
      commit: member.headSha,
      onto: parent ? `#${parent.number}` : trunk,
      pastMerged: isRoot ? (member.mergedBelow?.number ?? null) : null,
      base: isRoot && member.baseRef !== trunk ? trunk : null,
    }
  })
  const locked = plan.members.filter((member) => !member.canPush)
  const blocker = !plan.members.length
    ? "This pull request isn’t in a stack any more."
    : locked.length
      ? `You can’t push to ${numbers(locked.map(({ number }) => number))}.`
      : null
  return { steps, blocker }
}

/** What is out of the ordinary about the first one, whose base was merged. */
export function mergeNote(
  step: MergeStep,
  { steps, trunk }: MergeScope
): string | undefined {
  // The ones above always move once the one below them is merged.
  return step.base && step === steps[0] ? `Moves to ${trunk} first` : undefined
}

export function rebaseNote(step: RebaseStep): string | undefined {
  const parts = [
    step.pastMerged ? `Leaves merged #${step.pastMerged} behind` : "",
    step.base ? `Moves to ${step.base}` : "",
  ].filter(Boolean)
  return parts.length ? parts.join(". ") : undefined
}

export interface MergeResult {
  merged: number[]
  failed: { number: number; message: string } | null
  /** The ones above a failure, never tried. */
  skipped: number[]
  /** Whether GitHub put the stack in its merge queue instead. */
  isQueued: boolean
  /** Whether GitHub was asked for all at once, so some may have landed. */
  isUnsure?: boolean
}

interface MergeRun {
  scope: MergeScope
  method: MergeMethod
  bypass: boolean
  mergeOne: (step: MergeStep) => Promise<void>
  /** Merges GitHub's own stack, and says whether it queued it. */
  mergeNative: (target: MergeStep) => Promise<boolean>
  onStatus: (number: number, status: StepStatus) => void
}

/**
 * Merges the stack base first, and stops at the first one that doesn't
 * merge: the ones above it are never tried.
 */
export async function runMerge({
  scope,
  mergeOne,
  mergeNative,
  onStatus,
}: MergeRun): Promise<MergeResult> {
  const numbers = scope.steps.map(({ number }) => number)
  const target = scope.steps.at(-1)
  if (scope.isNative && target) {
    for (const number of numbers) onStatus(number, "working")
    try {
      const isQueued = await mergeNative(target)
      for (const number of numbers) onStatus(number, "done")
      return { merged: numbers, failed: null, skipped: [], isQueued }
    } catch (error) {
      for (const number of numbers) onStatus(number, "failed")
      return {
        merged: [],
        failed: { number: target.number, message: messageOf(error) },
        skipped: [],
        isQueued: false,
        isUnsure: true,
      }
    }
  }
  const merged: number[] = []
  for (const [index, step] of scope.steps.entries()) {
    onStatus(step.number, "working")
    try {
      await mergeOne(step)
    } catch (error) {
      onStatus(step.number, "failed")
      const skipped = numbers.slice(index + 1)
      for (const number of skipped) onStatus(number, "skipped")
      return {
        merged,
        failed: { number: step.number, message: messageOf(error) },
        skipped,
        isQueued: false,
      }
    }
    merged.push(step.number)
    onStatus(step.number, "done")
  }
  return { merged, failed: null, skipped: [], isQueued: false }
}

/** What a toast says once a merge ends, with what landed and what didn't. */
export function mergeOutcome(
  result: MergeResult,
  trunk: string
): { isError: boolean; title: string; description: string } {
  if (!result.failed) {
    return {
      isError: false,
      title: result.isQueued
        ? "The stack is in the merge queue"
        : `Merged the stack into ${trunk}`,
      description: result.isQueued
        ? `GitHub merges ${numbers(result.merged)} once the queue gets to them.`
        : `${numbers(result.merged)} ${result.merged.length === 1 ? "was" : "were"} merged, base first.`,
    }
  }
  const { number, message } = result.failed
  const parts = [
    result.merged.length
      ? `${numbers(result.merged)} ${result.merged.length === 1 ? "was" : "were"} merged.`
      : result.isUnsure
        ? // The message says what is known.
          ""
        : "Nothing was merged.",
    // What GitHub said, named after the one it's about.
    message.includes(`#${number}`) ? message : `#${number}: ${message}`,
    result.skipped.length
      ? `${numbers(result.skipped)} ${result.skipped.length === 1 ? "wasn’t" : "weren’t"} tried.`
      : "",
  ]
  return {
    isError: true,
    title: `Couldn’t merge #${number}`,
    description: parts.filter(Boolean).join(" "),
  }
}

/** Each step's status once a rebase report arrives. */
export function rebaseStatuses(
  report: RebaseReport,
  steps: RebaseStep[]
): Map<number, StepStatus> {
  const statuses = new Map<number, StepStatus>()
  for (const { number } of steps) {
    const layer = report.layers.find((layer) => layer.number === number)
    statuses.set(
      number,
      layer ? (layer.pushed ? "done" : "unchanged") : "skipped"
    )
  }
  const failed = report.failure?.number
  if (failed !== undefined && failed !== null && statuses.has(failed)) {
    statuses.set(failed, "failed")
  }
  return statuses
}

/** What a toast says once a rebase ends. */
export function rebaseOutcome(report: RebaseReport): {
  isError: boolean
  title: string
  description: string
} {
  if (report.failure) {
    return {
      isError: true,
      title: "Couldn’t rebase the stack",
      description: report.failure.message,
    }
  }
  const pushed = report.layers.filter(({ pushed }) => pushed)
  const leftOut = report.layers.reduce((sum, { leftOut }) => sum + leftOut, 0)
  const moved = report.layers.find(({ retargeted }) => retargeted)
  const parts = [
    pushed.length
      ? `Pushed ${numbers(pushed.map(({ number }) => number))}.`
      : "Every branch was already on the one below it.",
    moved ? `#${moved.number} now goes into ${moved.retargeted}.` : "",
    leftOut
      ? `${leftOut} ${leftOut === 1 ? "commit was" : "commits were"} left out, since what’s below already had ${leftOut === 1 ? "its changes" : "their changes"}.`
      : "",
  ]
  return {
    isError: false,
    title: pushed.length ? "Rebased the stack" : "The stack is up to date",
    description: parts.filter(Boolean).join(" "),
  }
}

/** `#12`, `#12 and #13`, `#12, #13 and #14`. */
export function numbers(list: readonly number[]): string {
  const names = list.map((number) => `#${number}`)
  if (names.length <= 1) return names.join("")
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
}

function sameUrl(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
