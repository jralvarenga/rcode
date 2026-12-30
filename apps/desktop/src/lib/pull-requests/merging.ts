import type { StepTone } from "@/lib/pull-requests/readiness"
import type { MergeMethod, PullRequestDetail } from "@/models/pull-request"

export interface MergeCondition {
  tone: StepTone
  label: string
}

/**
 * `unverified`: the host can't tell rcode whether its rules let it merge, as
 * on a self-hosted server the account can't read branch protection of, so
 * the server decides when the merge is sent.
 */
export type MergeReadiness = "ready" | "waiting" | "blocked" | "unverified"

export const mergeMethods: Record<MergeMethod, string> = {
  merge: "Merge",
  squash: "Squash and merge",
  rebase: "Rebase and merge",
}

/** The merge button's words while auto-merge would be turned on. */
export const autoMethods: Record<MergeMethod, string> = {
  merge: "Enable auto-merge",
  squash: "Enable auto-squash",
  rebase: "Enable auto-rebase",
}

const autoVerbs: Record<MergeMethod, string> = {
  merge: "Merges",
  squash: "Squashes and merges",
  rebase: "Rebases and merges",
}

/** What auto-merge will do, and who turned it on. */
export function autoMergeWords(
  method: MergeMethod | null,
  by: string | undefined
): string {
  const what = `${method ? autoVerbs[method] : "Merges"} once the conditions are met`
  return by ? `${what}. Turned on by ${by}.` : `${what}.`
}

/** What the merge waits for, and what is already there. */
export function mergeConditions(pr: PullRequestDetail): MergeCondition[] {
  const found = [
    pr.state === "draft"
      ? ({ tone: "blocked", label: "It’s still a draft" } as const)
      : undefined,
    describeApproval(pr),
    describeConflicts(pr),
    describeRequiredChecks(pr),
  ].filter((condition) => condition !== undefined)
  // Hosts have rules they don't tell apart, like resolved threads.
  if (
    pr.merging.status === "blocked" &&
    found.every(({ tone }) => tone === "done" || tone === "none")
  ) {
    found.push({ tone: "blocked", label: "A rule of the branch blocks it" })
  }
  if (pr.merging.status === "unverified") {
    found.push({
      tone: "none",
      label: "The server checks its own rules when you merge",
    })
  }
  return found
}

export function mergeReadiness(pr: PullRequestDetail): MergeReadiness {
  const { status } = pr.merging
  if (
    pr.state === "open" &&
    ["clean", "unstable", "has_hooks"].includes(status)
  ) {
    return "ready"
  }
  if (mergeConditions(pr).some(({ tone }) => tone === "blocked")) {
    return "blocked"
  }
  return pr.state === "open" && status === "unverified"
    ? "unverified"
    : "waiting"
}

/** Whether an admin could merge it past the rules it doesn't meet. */
export function canBypass(pr: PullRequestDetail): boolean {
  return (
    pr.merging.canBypass &&
    pr.state === "open" &&
    ["blocked", "behind"].includes(pr.merging.status)
  )
}

function describeApproval(pr: PullRequestDetail): MergeCondition | undefined {
  if (pr.reviewDecision === "changes_requested") {
    return { tone: "blocked", label: "A reviewer asked for changes" }
  }
  if (pr.reviewDecision === "approved") {
    return { tone: "done", label: "Approved" }
  }
  const approved = pr.reviewers.filter(
    ({ state }) => state === "approved"
  ).length
  // GitHub gives no decision when an organization's ruleset asks for them.
  if (pr.reviewDecision !== "review_required") {
    if (!pr.merging.requiredApprovals) return undefined
    if (approved >= pr.merging.requiredApprovals) {
      return { tone: "done", label: "Approved" }
    }
  }
  // Not every approval counts, so there is always one more to get.
  const missing = Math.max(1, pr.merging.requiredApprovals - approved)
  return {
    tone: "blocked",
    label: `Requires ${missing} more ${missing === 1 ? "approval" : "approvals"}`,
  }
}

function describeConflicts(pr: PullRequestDetail): MergeCondition | undefined {
  if (pr.mergeable === "conflicting" || pr.merging.status === "dirty") {
    return { tone: "blocked", label: "Branch has conflicts" }
  }
  // A host that doesn't say isn't still checking.
  if (pr.mergeable === null && pr.merging.status !== "behind") return undefined
  if (pr.mergeable !== "mergeable" && pr.mergeable !== null) {
    return { tone: "waiting", label: "Checking for conflicts" }
  }
  if (pr.merging.status === "behind") {
    return { tone: "blocked", label: `Branch is behind ${pr.baseRef}` }
  }
  return { tone: "done", label: "No conflicts" }
}

function describeRequiredChecks(
  pr: PullRequestDetail
): MergeCondition | undefined {
  const required = pr.checks.filter(({ isRequired }) => isRequired)
  if (!required.length) {
    const failed = pr.checks.filter(({ status }) => status === "failed").length
    if (!failed) return undefined
    return {
      tone: "none",
      label: `${failed} optional ${failed === 1 ? "check" : "checks"} failed`,
    }
  }
  const done = required.filter(
    ({ status }) => status === "passed" || status === "skipped"
  ).length
  const label = `${done}/${required.length} required ${required.length === 1 ? "check" : "checks"} passed`
  if (done === required.length) return { tone: "done", label }
  const isPending = required.every(
    ({ status }) => status !== "failed" && status !== "cancelled"
  )
  return { tone: isPending ? "waiting" : "blocked", label }
}
