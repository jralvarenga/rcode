import type { AgentProvider } from "@/lib/agents/providers"
import type { ConnectionSummary } from "@/lib/connection-summary"
import type {
  AgentStatus,
  AgentTask,
  AgentTaskKind,
} from "@/models/agents/connection"

const runningLabels: Record<AgentTaskKind, string> = {
  signIn: "Signing in",
  install: "Installing",
  update: "Updating",
}

const failedLabels: Record<AgentTaskKind, string> = {
  signIn: "Sign-in failed",
  install: "Install failed",
  update: "Update failed",
}

/**
 * Returns the task when it still matters: one that is running, or one that
 * didn't finish the job. Those stay until they are dismissed, unless the
 * provider got there another way, for example from a terminal.
 */
export function relevantTask(
  status: AgentStatus,
  task: AgentTask | undefined
): AgentTask | undefined {
  if (!task) return undefined
  if (task.status === "running") return task
  if (task.status === "handedOff") {
    return status.auth === "signedIn" ? undefined : task
  }
  if (task.status !== "failed") return undefined
  if (task.kind === "install" && status.installed) return undefined
  return task
}

/** Sums up a provider's connection in a word or two, short enough for a tile. */
export function describeStatus(
  status: AgentStatus,
  latestTask: AgentTask | undefined
): ConnectionSummary {
  const task = relevantTask(status, latestTask)
  if (task?.status === "running") {
    return { tone: "busy", label: runningLabels[task.kind] }
  }

  const summary = describeIdle(status)
  const isConnected = task?.kind === "signIn" && status.auth === "signedIn"
  if (task?.status === "failed" && !isConnected) {
    return { ...summary, tone: "error", label: failedLabels[task.kind] }
  }
  return summary
}

function describeIdle({ installed, auth }: AgentStatus): ConnectionSummary {
  if (!installed) return { tone: "off", label: "Not installed" }
  if (auth === "signedOut") return { tone: "attention", label: "Signed out" }
  if (auth === "signedIn") return { tone: "ready", label: "Connected" }
  return { tone: "attention", label: "Not confirmed" }
}

/** Says what a provider's command is doing, or why it stopped. */
export function describeTask({ cli }: AgentProvider, task: AgentTask): string {
  if (task.status === "handedOff") {
    return `Finish signing in to ${cli} in the Terminal window that opened.`
  }
  if (task.status === "failed") {
    return task.message ?? `${cli} stopped before it finished.`
  }
  if (task.kind === "signIn") {
    return `Finish signing in to ${cli} in your browser. This page updates on its own.`
  }
  return task.kind === "install"
    ? `Running the official ${cli} installer…`
    : `Updating ${cli} with its own updater…`
}
