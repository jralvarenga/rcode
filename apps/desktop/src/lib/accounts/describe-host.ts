import type { AccountHost } from "@/lib/accounts/hosts"
import type { ConnectionSummary } from "@/lib/connection-summary"
import type { AccountTask, HostStatus } from "@/models/accounts/connection"

/** Returns the task while it runs, or when it failed and still matters. */
export function relevantTask(
  status: HostStatus,
  task: AccountTask | undefined
): AccountTask | undefined {
  if (task?.status === "running") return task
  if (task?.status !== "failed") return undefined
  return task.kind === "install" && status.installed ? undefined : task
}

/** Sums up a host's connection in a word or two, short enough for its tile. */
export function describeHost(
  status: HostStatus,
  latestTask: AccountTask | undefined
): ConnectionSummary {
  const task = relevantTask(status, latestTask)
  if (task?.status === "running") {
    return {
      tone: "busy",
      label: task.kind === "install" ? "Installing" : "Signing in",
    }
  }
  return describeIdle(status)
}

function describeIdle({
  installed,
  auth,
  accounts,
}: HostStatus): ConnectionSummary {
  if (!installed) return { tone: "off", label: "Not installed" }
  if (auth === "signedOut") return { tone: "attention", label: "Signed out" }
  if (auth === "unknown") return { tone: "attention", label: "Not confirmed" }
  if (accounts.some(({ active, error }) => active && error)) {
    return { tone: "attention", label: "Check account" }
  }
  return {
    tone: "ready",
    label: accounts.length > 1 ? `${accounts.length} accounts` : "Connected",
  }
}

/** Titles the toast of a command that failed. */
export function taskErrorTitle(
  { name, cli }: AccountHost,
  kind: AccountTask["kind"]
): string {
  return kind === "install"
    ? `Couldn’t install ${cli}`
    : `Couldn’t sign in to ${name}`
}

/** Says what a host's command is doing, what it needs, or why it stopped. */
export function describeTask(
  { name, cli }: AccountHost,
  task: AccountTask
): string {
  if (task.status === "failed") {
    return task.message ?? `${cli} stopped before it finished.`
  }
  if (task.kind === "install") return `Installing ${cli}…`
  return task.code
    ? `Enter this code on ${name}. This page updates on its own.`
    : `Finish signing in to ${name} in your browser. This page updates on its own.`
}
