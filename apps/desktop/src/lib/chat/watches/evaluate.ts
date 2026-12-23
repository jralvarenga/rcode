import {
  describeSubject,
  formatMinutes,
  shorten,
  timeoutMinutes,
} from "@/lib/chat/watches/spec"
import type {
  WatchCheck,
  WatchNote,
  WatchSnapshot,
  WatchSpec,
} from "@/models/watch"

/** What a look at a watched thing found worth waking the agent for. */
export type Finding = {
  /** One line for the person, such as "All 6 checks passed". */
  title: string
  /** Everything the agent is told, after the title. */
  details: string[]
  /** Whether there is nothing left to wait for. */
  isFinal: boolean
}

/**
 * Compares how something stands now with how it stood the last time rcode
 * looked, which is missing the first time, and says what to tell the agent.
 */
export function evaluate(
  spec: WatchSpec,
  before: WatchSnapshot | undefined,
  now: WatchSnapshot
): Finding | undefined {
  if (spec.kind !== now.kind) return undefined
  switch (now.kind) {
    case "pullRequest":
      return pullRequest(
        before?.kind === "pullRequest" ? before : undefined,
        now
      )
    case "checks":
      return checksDone(now.checks, "")
    case "command":
      return spec.kind === "command"
        ? command(
            spec.until,
            before?.kind === "command" ? before : undefined,
            now
          )
        : undefined
    case "file":
      return spec.kind === "file"
        ? file(spec.text, before?.kind === "file" ? before : undefined, now)
        : undefined
    case "process":
      return now.running
        ? undefined
        : { title: "The process exited", details: [], isFinal: true }
    case "url":
      return spec.kind === "url" ? url(spec.status, now) : undefined
  }
}

type PullRequestSnapshot = Extract<WatchSnapshot, { kind: "pullRequest" }>

function pullRequest(
  before: PullRequestSnapshot | undefined,
  now: PullRequestSnapshot
): Finding | undefined {
  const found: Finding[] = []
  const isOver = now.state === "merged" || now.state === "closed"
  if (isOver && before?.state !== now.state) {
    found.push({ title: `It was ${now.state}`, details: [], isFinal: true })
  }
  const wasDone =
    before !== undefined &&
    before.head === now.head &&
    isComplete(before.checks)
  if (!isOver && !wasDone) {
    const checks = checksDone(now.checks, "")
    if (checks) found.push({ ...checks, isFinal: false })
  }
  if (before) {
    const priorReviews = new Map(
      before.reviews.map((note) => [key(note), note])
    )
    for (const review of now.reviews.filter(
      (note) => priorReviews.get(key(note))?.state !== note.state
    )) {
      found.push({
        title: `${review.author} ${reviewVerb(review.state)}`,
        details: review.body ? [quote(review.body)] : [],
        isFinal: false,
      })
    }
    const comments = added(before.comments, now.comments)
    if (comments.length) {
      const authors = [...new Set(comments.map(({ author }) => author))]
      found.push({
        title:
          comments.length === 1
            ? `${authors[0]} commented`
            : `${comments.length} new comments from ${list(authors)}`,
        details: describeNotes(comments),
        isFinal: false,
      })
    }
    // Review bots often rewrite their review or summary after each push.
    const editedReviews = changed(before.reviews, now.reviews)
    const edited = [...editedReviews, ...changed(before.comments, now.comments)]
    if (edited.length) {
      const authors = [...new Set(edited.map(({ author }) => author))]
      found.push({
        title:
          edited.length === 1
            ? `${authors[0]} edited ${editedReviews.length ? "a review" : "a comment"}`
            : `${edited.length} reviews or comments were edited by ${list(authors)}`,
        details: describeNotes(edited),
        isFinal: false,
      })
    }
  }
  return merge(found)
}

/** The first finding leads, and the others follow in its details. */
function merge(found: Finding[]): Finding | undefined {
  const [first, ...rest] = found
  if (!first) return undefined
  return {
    title: first.title,
    details: [
      ...first.details,
      ...rest.flatMap(({ title, details }) => [title, ...details]),
    ],
    isFinal: found.some(({ isFinal }) => isFinal),
  }
}

/** The most comments one message quotes, so a big review stays readable. */
const MAX_QUOTED = 12

/**
 * Who wrote it, when and what it decided. The id when there is one, since an
 * edit keeps it. Watches saved before ids were kept have none.
 */
function key({ id, author, at, state }: WatchNote): string {
  return id ?? `${author}\n${at}\n${state}`
}

function added(before: WatchNote[], now: WatchNote[]): WatchNote[] {
  const seen = new Set(before.map(key))
  return now.filter((note) => !seen.has(key(note)))
}

/**
 * Notes edited since the last look, such as a review bot's summary that it
 * rewrites after each push.
 */
function changed(before: WatchNote[], now: WatchNote[]): WatchNote[] {
  const seen = new Map(before.map((note) => [key(note), note]))
  return now.filter((note) => {
    const old = seen.get(key(note))
    if (!old || old.updated === undefined || note.updated === undefined) {
      return false
    }
    return old.updated !== note.updated && old.body !== note.body
  })
}

/** One line per note, with the file and line of an inline comment. */
function describeNotes(notes: WatchNote[]): string[] {
  const lines = notes.slice(0, MAX_QUOTED).map((note) => {
    const where = note.path
      ? ` on ${note.path}${note.line ? `:${note.line}` : ""}`
      : ""
    return `${note.author}${where}: ${quote(note.body)}`
  })
  const left = notes.length - MAX_QUOTED
  if (left > 0) lines.push(`…and ${left} more.`)
  return lines
}

function reviewVerb(state: string): string {
  switch (state) {
    case "approved":
      return "approved it"
    case "changes_requested":
      return "requested changes"
    case "dismissed":
      return "dismissed a review"
    default:
      return "reviewed it"
  }
}

export function isPending({ status }: WatchCheck): boolean {
  return status === "queued" || status === "running"
}

export function isComplete(checks: WatchCheck[]): boolean {
  return checks.length > 0 && !checks.some(isPending)
}

/** Says how the checks went, once all of them have finished. */
function checksDone(checks: WatchCheck[], prefix: string): Finding | undefined {
  if (!isComplete(checks)) return undefined
  const failed = checks.filter(({ status }) => status === "failed")
  const passed = checks.filter(({ status }) => status === "passed")
  const count = `${checks.length} ${checks.length === 1 ? "check" : "checks"}`
  const title = failed.length
    ? `${failed.length} of ${count} failed`
    : passed.length === checks.length
      ? `All ${count} passed`
      : `${count} finished, none failed`
  return {
    title: prefix + title,
    details: checks.map(
      ({ name, status, url }) =>
        `- ${name}: ${status}${url && status === "failed" ? ` (${url})` : ""}`
    ),
    isFinal: true,
  }
}

type CommandSnapshot = Extract<WatchSnapshot, { kind: "command" }>

function command(
  until: "success" | "failure" | "change",
  before: CommandSnapshot | undefined,
  now: CommandSnapshot
): Finding | undefined {
  const output = now.output ? [fence(clip(now.output, 1500))] : []
  const exit =
    now.exitCode === null ? "ran out of time" : `exited with ${now.exitCode}`
  if (until === "success") {
    return now.exitCode === 0
      ? { title: "The command passed", details: output, isFinal: true }
      : undefined
  }
  if (until === "failure") {
    return now.exitCode !== 0
      ? { title: `The command ${exit}`, details: output, isFinal: true }
      : undefined
  }
  if (!before) return undefined
  if (before.exitCode === now.exitCode && before.output === now.output) {
    return undefined
  }
  return {
    title:
      before.exitCode === now.exitCode
        ? "Its output changed"
        : `The command now ${exit}`,
    details: output,
    isFinal: true,
  }
}

type FileSnapshot = Extract<WatchSnapshot, { kind: "file" }>

function file(
  text: string | undefined,
  before: FileSnapshot | undefined,
  now: FileSnapshot
): Finding | undefined {
  if (text) {
    // A file that was emptied or replaced starts counting again.
    const seen = before?.exists && now.size >= before.size ? before.matches : 0
    if (!before) return undefined
    const appendedMatch =
      now.lastMatchEnd != null && now.lastMatchEnd > before.size
    if (!appendedMatch && now.matches <= seen) return undefined
    return {
      title: `“${shorten(text, 40)}” appeared`,
      details: now.line ? [fence(now.line)] : [],
      isFinal: true,
    }
  }
  if (!before) return undefined
  if (before.exists !== now.exists) {
    return {
      title: now.exists ? "The file was created" : "The file was deleted",
      details: [],
      isFinal: true,
    }
  }
  if (before.modified === now.modified && before.size === now.size) {
    return undefined
  }
  return { title: "The file changed", details: [], isFinal: true }
}

function url(
  expected: number | undefined,
  now: Extract<WatchSnapshot, { kind: "url" }>
): Finding | undefined {
  if (now.status === null) return undefined
  const isReady = expected
    ? now.status === expected
    : now.status >= 200 && now.status < 400
  return isReady
    ? { title: `It answered ${now.status}`, details: [], isFinal: true }
    : undefined
}

/** The message a watch sends the agent. */
export function toMessage(
  spec: WatchSpec,
  finding: Finding,
  link?: string
): string {
  const subject = describeSubject(spec)
  const lines = [
    `[Watch update · ${subject}] ${finding.title}.`,
    ...finding.details,
  ]
  if (!finding.isFinal) {
    lines.push(
      `(${link ? `Read all of it at ${link}. ` : ""}This watch keeps going until the pull request is merged or closed.)`
    )
  }
  return lines.join("\n")
}

/** The message for a watch that stopped before it saw anything. */
export function toEndMessage(
  spec: WatchSpec,
  why: "expired" | "failed",
  error?: string
): { title: string; text: string } {
  const subject = describeSubject(spec)
  const title =
    why === "expired"
      ? `Stopped after ${formatMinutes(timeoutMinutes(spec))} without a change`
      : "rcode couldn't keep watching"
  const detail =
    why === "expired"
      ? "I stopped watching because it took too long. Look at it yourself, and start another watch if you still need one."
      : `It kept failing${error ? `: ${error}` : ""}. Look at it yourself, or start another watch.`
  return { title, text: `[Watch update · ${subject}] ${detail}` }
}

/** The end of a long output, where what went wrong usually is. */
function clip(text: string, max: number): string {
  return text.length > max ? `…${text.slice(-max)}` : text
}

function quote(body: string): string {
  return `“${shorten(body.replace(/\s+/g, " "), 1200)}”`
}

function fence(text: string): string {
  return `\`\`\`\n${text}\n\`\`\``
}

function list(items: string[]): string {
  if (items.length < 3) return items.join(" and ")
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`
}
