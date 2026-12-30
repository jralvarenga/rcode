import { isComplete, isPending } from "@/lib/chat/watches/evaluate"
import {
  describeSubject,
  describeWatch,
  formatMinutes,
} from "@/lib/chat/watches/spec"
import { formatNumber, hostName, sentenceTerm } from "@/lib/pull-requests/hosts"
import type { Watch, WatchCheck, WatchHost } from "@/models/watch"

/** A short wait, the way it's said: "12s", "4 min", "2 h". */
export function formatWait(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  const hours = minutes / 60
  return `${hours < 10 ? hours.toFixed(1).replace(/\.0$/, "") : Math.round(hours)} h`
}

/** A countdown that ticks: "4:05", "1:02:09". */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = String(total % 60).padStart(2, "0")
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`
}

export function formatClock(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  })
}

/** How many checks are done, as "4 of 6 checks". */
export function countChecks(checks: WatchCheck[]): string {
  const done = checks.filter((check) => !isPending(check)).length
  return `${done} of ${checks.length} ${checks.length === 1 ? "check" : "checks"}`
}

/** One line on where an active watch stands, for its row. */
export function describeProgress(watch: Watch, now: number): string {
  const { spec, snapshot } = watch
  if (!spec) return watch.reason ?? ""
  if (watch.status === "approval") return "Waiting for you to allow it"
  if (watch.error) {
    const retry = watch.nextAt
      ? ` · retrying in ${formatWait(watch.nextAt - now)}`
      : ""
    return `Couldn't read it${retry}`
  }
  if (spec.kind === "timer") {
    return `Goes off in ${formatCountdown(watch.createdAt + spec.after * 60_000 - now)}`
  }
  if (!snapshot) return "Taking a first look…"
  switch (snapshot.kind) {
    case "pullRequest": {
      if (snapshot.state === "draft" && !snapshot.checks.length) return "Draft"
      if (!snapshot.checks.length) return "No checks yet · watching for reviews"
      if (isComplete(snapshot.checks)) {
        const failed = snapshot.checks.filter(
          ({ status }) => status === "failed"
        )
        return failed.length
          ? `${failed.length} failed · watching for a fix or reviews`
          : "Checks passed · watching for reviews"
      }
      return `${countChecks(snapshot.checks)} done`
    }
    case "checks":
      return snapshot.checks.length
        ? `${countChecks(snapshot.checks)} done`
        : "No checks yet"
    case "command": {
      const exit =
        snapshot.exitCode === null ? "timed out" : `exited ${snapshot.exitCode}`
      return `Last run ${exit} · next in ${formatWait((watch.nextAt ?? now) - now)}`
    }
    case "file":
      if (!snapshot.exists) return "Not there yet"
      return spec.kind === "file" && spec.text
        ? `Not yet · ${formatSize(snapshot.size)}`
        : `No change yet · ${formatSize(snapshot.size)}`
    case "process":
      return snapshot.running ? "Still running" : "Exited"
    case "url":
      return snapshot.status === null
        ? (snapshot.error ?? "No answer yet")
        : `Answered ${snapshot.status} · trying again`
  }
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** What became of a watch that is over, for the reply. */
export function describeOutcome(watch: Watch): string {
  switch (watch.status) {
    case "approval":
      return "Waiting for you"
    case "watching":
      return "Watching"
    case "done":
      return watch.events.at(-1)?.title ?? "Done"
    case "stopped":
      return "Stopped"
    case "expired":
      return "Gave up waiting"
    case "failed":
      return watch.spec ? "Stopped watching" : "Not started"
  }
}

const checkOrder: Record<WatchCheck["status"], number> = {
  failed: 0,
  running: 1,
  queued: 2,
  passed: 3,
  cancelled: 4,
  skipped: 5,
}

/** What failed first, then what runs and waits, then what is over. */
export function sortChecks(checks: WatchCheck[]): WatchCheck[] {
  return checks.toSorted((a, b) => checkOrder[a.status] - checkOrder[b.status])
}

/** The checks in words: "1 failed, 2 running, 3 passed". */
export function summarizeChecks(checks: WatchCheck[]): string {
  const counts = new Map<string, number>()
  for (const { status } of sortChecks(checks)) {
    const key = status === "cancelled" ? "skipped" : status
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return [...counts].map(([status, count]) => `${count} ${status}`).join(", ")
}

/** How each host is named where rcode links to it. */
export const hostNames: Record<WatchHost, string> = {
  github: hostName("github"),
  gitlab: hostName("gitlab"),
  bitbucket: hostName("bitbucket"),
  forgejo: hostName("forgejo"),
  bitbucketDataCenter: hostName("bitbucketDataCenter"),
  origin: hostName("origin"),
  azure: hostName("azure"),
}

/** The row's title: what it watches, in a few words. */
export function describeTitle(watch: Watch): string {
  const { spec } = watch
  if (!spec) return "Watch"
  if (spec.kind === "pullRequest" && !spec.label) {
    const { snapshot } = watch
    if (snapshot?.kind === "pullRequest" && snapshot.host === "gitlab") {
      return `${sentenceTerm("gitlab")} ${formatNumber("gitlab", snapshot.number)}`
    }
    return describeSubject(spec)
  }
  if (spec.kind === "command" && watch.status === "approval") {
    return `Allow a command every ${formatWait(spec.every * 1000)}?`
  }
  return describeWatch(spec)
}

/** The muted line after the title: the thing itself, as it's known. */
export function describeSubtitle(watch: Watch): string | undefined {
  const { spec, snapshot } = watch
  if (!spec) return undefined
  switch (spec.kind) {
    case "pullRequest":
      return snapshot?.kind === "pullRequest" ? snapshot.title : undefined
    case "checks":
      return snapshot?.kind === "checks" ? snapshot.sha.slice(0, 7) : spec.ref
    case "command":
      return spec.command
    case "file":
      return spec.text ? describeSubject(spec) : spec.path
    case "process":
      return undefined
    case "url":
      return spec.status ? `until ${spec.status}` : undefined
    case "timer":
      return spec.label ? `${formatMinutes(spec.after)} timer` : undefined
  }
}

/** One short figure at the row's end, in mono: "4/7", "12:04", "exit 1". */
export function describeFigure(watch: Watch, now: number): string | undefined {
  const { spec, snapshot } = watch
  if (!spec || watch.status === "approval") return undefined
  if (watch.error) return "retrying"
  if (spec.kind === "timer") {
    return formatCountdown(watch.createdAt + spec.after * 60_000 - now)
  }
  if (!snapshot) return "…"
  switch (snapshot.kind) {
    case "pullRequest":
    case "checks": {
      const { checks } = snapshot
      if (!checks.length)
        return snapshot.kind === "pullRequest" ? snapshot.state : "—"
      return `${checks.filter((check) => !isPending(check)).length}/${checks.length}`
    }
    case "command":
      return snapshot.exitCode === null
        ? "timeout"
        : `exit ${snapshot.exitCode}`
    case "file":
      return snapshot.exists ? formatSize(snapshot.size) : "missing"
    case "process":
      return snapshot.running ? "running" : "exited"
    case "url":
      return snapshot.status === null ? "no answer" : String(snapshot.status)
  }
}
