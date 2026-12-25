import { deadline, describeSubject } from "@/lib/chat/watches/spec"
import type { Conversation } from "@/models/chat"
import type { Watch, WatchSpec, WatchStatus } from "@/models/watch"

/** How many watches a chat may have going at once. */
export const MAX_ACTIVE = 6

/** Reads that may fail in a row before a watch gives up. */
export const MAX_ERRORS = 5

export function isActive({ status }: Pick<Watch, "status">): boolean {
  return status === "watching" || status === "approval"
}

/** Whether a watch of the chat will wake its agent. */
export function isWatching(chat: Pick<Conversation, "watches">): boolean {
  return chat.watches?.some(isActive) ?? false
}

export function activeWatches(chat: Pick<Conversation, "watches">): Watch[] {
  return chat.watches?.filter(isActive) ?? []
}

/** A watch that starts now, or waits for the person when `reason` says why. */
export function createWatch(
  turnId: string,
  source: string,
  spec: WatchSpec,
  now: number,
  reason?: string
): Watch {
  return {
    id: crypto.randomUUID(),
    turnId,
    source,
    spec,
    status: reason ? "approval" : "watching",
    reason,
    createdAt: now,
    until: deadline(spec, now),
    nextAt: now,
    errors: 0,
    events: [],
  }
}

/** A block that can't be watched, kept so the reply can say why. */
export function brokenWatch(
  turnId: string,
  source: string,
  reason: string,
  now: number
): Watch {
  return {
    id: crypto.randomUUID(),
    turnId,
    source,
    status: "failed",
    reason,
    createdAt: now,
    until: now,
    errors: 0,
    events: [],
    endedAt: now,
  }
}

export function endWatch(
  watch: Watch,
  status: WatchStatus,
  now: number
): Watch {
  return { ...watch, status, nextAt: undefined, endedAt: now }
}

/** A command allowed by the person starts counting its time from then. */
export function approveWatch(watch: Watch, now: number): Watch {
  if (watch.status !== "approval" || !watch.spec) return watch
  return {
    ...watch,
    status: "watching",
    reason: undefined,
    createdAt: now,
    until: deadline(watch.spec, now),
    nextAt: now,
  }
}

/** Waits longer after each failed read, up to five minutes. */
export function retryDelay(interval: number, errors: number): number {
  return Math.min(interval * 2 ** errors, 5 * 60_000)
}

/** Titles the toast of a watch that couldn't be read or started. */
export function watchErrorTitle({ spec }: Pick<Watch, "spec">): string {
  return spec
    ? `${describeSubject(spec)} couldn’t be read`
    : "Couldn’t start a watch"
}

/** What a watch looks at, for the row: "Pull request #17". */
export function watchSubject(watch: Watch): string {
  return watch.spec ? describeSubject(watch.spec) : "Watch"
}
