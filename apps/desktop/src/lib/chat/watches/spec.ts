import { hostWords, sentenceTerm } from "@/lib/pull-requests/hosts"
import type { ReplyPart } from "@/models/chat"
import { type WatchKind, type WatchSpec, watchSpecSchema } from "@/models/watch"

/** The language of the code block an agent starts a watch with. */
export const WATCH_LANGUAGE = "rcode-watch"

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/

/** What a block asked for, or why it can't be watched. */
export type ReadSpec =
  { source: string; spec: WatchSpec } | { source: string; error: string }

/** Finds every watch block in what an agent wrote, in order. */
export function findWatchBlocks(text: string): string[] {
  const blocks: string[] = []
  let marker = ""
  let body: string[] | undefined
  for (const line of text.split(/\r?\n/)) {
    const [, fence, info] = FENCE.exec(line) ?? []
    if (!marker) {
      if (!fence || (fence[0] === "`" && info?.includes("`"))) continue
      marker = fence
      body = info?.trim() === WATCH_LANGUAGE ? [] : undefined
    } else if (fence?.startsWith(marker) && !info?.trim()) {
      if (body) blocks.push(normalize(body.join("\n")))
      marker = ""
      body = undefined
    } else {
      body?.push(line)
    }
  }
  return blocks
}

/** The watch blocks of a reply's texts. */
export function findReplyWatches(parts: readonly ReplyPart[]): ReadSpec[] {
  return parts
    .flatMap((part) => (part.type === "text" ? findWatchBlocks(part.text) : []))
    .map(readSpec)
}

/** How the reply finds the watch its block started: by the same text. */
export function normalize(source: string): string {
  return source.trim()
}

export function readSpec(source: string): ReadSpec {
  let json: unknown
  try {
    json = JSON.parse(source)
  } catch {
    return { source, error: "It isn't valid JSON." }
  }
  const parsed = watchSpecSchema.safeParse(json)
  if (parsed.success) return { source, spec: parsed.data }
  const issue = parsed.error.issues[0]
  const where = issue?.path.length ? `${issue.path.join(".")}: ` : ""
  return { source, error: `${where}${issue?.message ?? "It can't be read."}` }
}

/** Minutes a watch waits at most, when the agent doesn't say. */
const DEFAULT_TIMEOUT: Record<WatchKind, number> = {
  pullRequest: 24 * 60,
  checks: 3 * 60,
  command: 2 * 60,
  file: 2 * 60,
  process: 6 * 60,
  url: 60,
  timer: 24 * 60,
}

/** How long a watch waits at most, in minutes. */
export function timeoutMinutes(spec: WatchSpec): number {
  return spec.kind === "timer"
    ? spec.after
    : (spec.timeout ?? DEFAULT_TIMEOUT[spec.kind])
}

/** When a watch gives up. A timer gives up only after it went off. */
export function deadline(spec: WatchSpec, from: number): number {
  const extra = spec.kind === "timer" ? 1 : 0
  return from + (timeoutMinutes(spec) + extra) * 60_000
}

/** How often rcode looks, in milliseconds. */
export function interval(spec: WatchSpec): number {
  switch (spec.kind) {
    case "pullRequest":
    case "checks":
      return 30_000
    case "command":
    case "url":
      return spec.every * 1000
    case "file":
    case "process":
      return 2000
    case "timer":
      return spec.after * 60_000
  }
}

/** GitLab calls them merge requests, and numbers them with `!`. */
function isMergeRequest(spec: Extract<WatchSpec, { kind: "pullRequest" }>) {
  return spec.host === "gitlab" || String(spec.pr).includes("/merge_requests/")
}

/** What it watches, as a noun: "pull request #17", "`npm test`". */
export function describeSubject(spec: WatchSpec): string {
  switch (spec.kind) {
    case "pullRequest": {
      const number =
        String(spec.pr).match(
          /\/(?:pull|merge_requests|pull-requests)\/(\d+)/
        )?.[1] ?? String(spec.pr).match(/^[#!]?(\d+)$/)?.[1]
      const host = isMergeRequest(spec) ? "gitlab" : undefined
      return `${sentenceTerm(host)} ${hostWords(host).mark}${number ?? spec.pr}`
    }
    case "checks":
      return `Checks on ${shortRef(spec.ref)}`
    case "command":
      return shorten(spec.command, 48)
    case "file":
      return spec.path.split("/").at(-1) || spec.path
    case "process":
      return `Process ${spec.pid}`
    case "url":
      return spec.url.replace(/^https?:\/\//, "").replace(/\/$/, "")
    case "timer":
      return `${formatMinutes(spec.after)} timer`
  }
}

/** The row's title: what it waits for, in a few words. */
export function describeWatch(spec: WatchSpec): string {
  if (spec.label) return spec.label
  switch (spec.kind) {
    case "pullRequest":
      return `Watching ${lower(describeSubject(spec))}`
    case "checks":
      return `Waiting for checks on ${shortRef(spec.ref)}`
    case "command":
      return spec.until === "change"
        ? "Watching a command's output"
        : `Waiting for a command to ${spec.until === "success" ? "pass" : "fail"}`
    case "file":
      return spec.text
        ? `Waiting for “${shorten(spec.text, 32)}”`
        : `Watching ${describeSubject(spec)}`
    case "process":
      return `Waiting for process ${spec.pid} to exit`
    case "url":
      return `Waiting for ${describeSubject(spec)}`
    case "timer":
      return `Checking back in ${formatMinutes(spec.after)}`
  }
}

export function formatMinutes(minutes: number): string {
  if (minutes < 1) return `${Math.round(minutes * 60)}s`
  if (minutes < 60) return `${Math.round(minutes)} min`
  const hours = minutes / 60
  return `${Number.isInteger(hours) ? hours : hours.toFixed(1)} h`
}

function shortRef(ref: string): string {
  return /^[0-9a-f]{12,40}$/.test(ref) ? ref.slice(0, 7) : ref
}

function lower(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1)
}

export function shorten(text: string, max: number): string {
  const line = text.split("\n")[0] ?? ""
  return line.length > max || line !== text
    ? `${line.slice(0, max).trimEnd()}…`
    : line
}
