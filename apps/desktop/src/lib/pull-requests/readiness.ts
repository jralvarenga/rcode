import type {
  Person,
  PullRequestCheck,
  PullRequestDetail,
  ReviewThread,
} from "@/models/pull-request"

/** How a step toward merging stands, for its tone and icon. */
export type StepTone = "done" | "waiting" | "blocked" | "none"

export interface Step {
  tone: StepTone
  label: string
}

/** Where the checks stand, in words: "3 of 4 checks passed". */
export function describeChecks(checks: PullRequestCheck[]): Step {
  if (!checks.length) return { tone: "none", label: "No checks" }
  const count = (status: PullRequestCheck["status"]) =>
    checks.filter((check) => check.status === status).length
  const failed = count("failed")
  const pending = count("running") + count("queued")
  const passed = count("passed")
  const noun = checks.length === 1 ? "check" : "checks"
  if (failed) {
    return {
      tone: "blocked",
      label: `${failed} of ${checks.length} ${noun} failed`,
    }
  }
  if (pending) {
    return {
      tone: "waiting",
      label: `${pending} of ${checks.length} ${noun} running`,
    }
  }
  const skipped = checks.length - passed
  const label =
    passed === checks.length
      ? `${checks.length === 1 ? "Check" : `All ${checks.length} checks`} passed`
      : passed === 0
        ? `${skipped} ${noun} skipped`
        : `${passed} passed, ${skipped} skipped`
  return { tone: "done", label }
}

const checkOrder: PullRequestCheck["status"][] = [
  "failed",
  "running",
  "queued",
  "cancelled",
  "passed",
  "skipped",
]

/** The checks that need attention first. */
export function sortChecks(checks: PullRequestCheck[]): PullRequestCheck[] {
  return [...checks].sort(
    (a, b) => checkOrder.indexOf(a.status) - checkOrder.indexOf(b.status)
  )
}

/** One status for all the checks, and how many ended without a problem. */
export function summarizeChecks(checks: PullRequestCheck[]) {
  return {
    status: sortChecks(checks)[0]?.status ?? "skipped",
    done: checks.filter(
      ({ status }) => status === "passed" || status === "skipped"
    ).length,
    label: describeChecks(checks).label,
  }
}

export interface Reviewer {
  person: Person
  /** A review's state, or its check's status for a bot that only comments. */
  state: string
  /** The threads it started that aren't resolved. */
  unresolved: number
  /** A team's people, each with where their own review stands, if they did one. */
  members: { person: Person; state: string | null }[]
  /** How many people the team has past those. */
  moreMembers: number
}

/**
 * Who reviews it. GitHub only lists those asked or with a verdict, so the ones
 * that just commented, as review bots do, are added from their reviews.
 */
export function listReviewers(pr: PullRequestDetail): Reviewer[] {
  const found = new Map<string, PullRequestDetail["reviewers"][number]>()
  for (const reviewer of pr.reviewers) {
    found.set(reviewer.person.login, reviewer)
  }
  const commented = [
    ...pr.timeline
      .filter(({ kind }) => kind === "review")
      .map(({ person }) => person),
    ...pr.threads.map(({ comments }) => comments[0]?.person ?? null),
  ]
  for (const person of commented) {
    if (!person || person.login === pr.author?.login) continue
    if (!found.has(person.login)) {
      found.set(person.login, {
        person,
        state: botCheck(person, pr.checks)?.status ?? "commented",
        members: [],
        moreMembers: 0,
      })
    }
  }
  const stateOf = (login: string) => {
    const state = found.get(login)?.state
    return state && state !== "requested" ? state : null
  }
  return [...found.values()].map(({ person, state, members, moreMembers }) => ({
    person,
    state,
    moreMembers,
    members: members.map((member) => ({
      person: member,
      state: stateOf(member.login),
    })),
    unresolved: pr.threads.filter(
      ({ resolved, comments }) =>
        !resolved && comments[0]?.person?.login === person.login
    ).length,
  }))
}

/** A review bot's own check: "cubic-dev-ai" runs "cubic · AI code reviewer". */
function botCheck(person: Person, checks: PullRequestCheck[]) {
  const firstWord = (text: string) =>
    text.toLowerCase().match(/[a-z0-9]+/)?.[0] ?? ""
  const name = firstWord(person.login)
  return checks.find(
    (check) => firstWord(check.name) === name && /review/i.test(check.name)
  )
}

/** The Linear issues its description and comments link to. */
export function findLinearIssues(
  pr: PullRequestDetail
): { key: string; url: string }[] {
  const text = [
    pr.body,
    ...pr.timeline.map(({ body }) => body),
    ...pr.threads.flatMap(({ comments }) => comments.map(({ body }) => body)),
  ].join("\n")
  const found = new Map<string, string>()
  for (const [url, key] of text.matchAll(
    /https:\/\/linear\.app\/[\w-]+\/issue\/([A-Za-z][A-Za-z0-9]*-\d+)/g
  )) {
    if (key) found.set(key.toUpperCase(), url)
  }
  return [...found].map(([key, url]) => ({ key, url }))
}

/** The comments on lines that still apply to the diff, by file. */
export function threadsByFile(
  threads: ReviewThread[]
): Map<string, ReviewThread[]> {
  const found = new Map<string, ReviewThread[]>()
  for (const thread of threads) {
    if (thread.outdated || thread.line === null || !thread.comments.length)
      continue
    found.set(thread.path, [...(found.get(thread.path) ?? []), thread])
  }
  return found
}

/** A short commit id, as git prints it. */
export function shortSha(sha: string): string {
  return sha.slice(0, 7)
}

/** How long a check took: "42s", "3m 05s". */
export function formatDuration(from: string | null, to: string | null): string {
  if (!from || !to) return ""
  const seconds = Math.round((Date.parse(to) - Date.parse(from)) / 1000)
  if (!Number.isFinite(seconds) || seconds < 0) return ""
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60)
    return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`
}
