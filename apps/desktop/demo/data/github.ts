import type { z } from "zod"

import type { FileDiff } from "@/models/agents/session"
import type { githubActivitySchema } from "@/models/github"
import type {
  PullRequestChange,
  pullRequestDetailSchema,
  pullRequestInboxSchema,
  pullRequestSummarySchema,
} from "@/models/pull-request"

import {
  emailReceipt,
  emailTheme,
  ordersSchema,
  shippingFix,
  shippingTest,
  stockBadge,
  toPatch,
  weeklyNaps,
} from "./diffs"
import { ago, now } from "./projects"
import { random } from "./random"

type Summary = z.input<typeof pullRequestSummarySchema>

export const LOGIN = "you"
const iso = (time: number) => new Date(time).toISOString()
const person = (login: string, isBot = false) => ({
  login,
  avatarUrl: null,
  isBot,
})

interface Pull {
  number: number
  title: string
  repository?: string
  author?: string
  state?: Summary["state"]
  days: number
  /** When the person last changed it here. */
  changedAt?: string
  headRef: string
  baseRef?: string
  body: string
  diffs: FileDiff[]
  checks?: Summary["checks"]
  mergeable?: string
  reviewDecision?: string | null
  comments?: { from: string; body: string; isBot?: boolean; at?: string }[]
}

const pulls: Pull[] = [
  {
    number: 44,
    title: "Move orders to Postgres",
    state: "draft",
    days: 0.1,
    headRef: "feat/orders-postgres",
    body: "Orders lived in a JSON file. It was a good file, and it had 48,210 orders in it.\n\n- Adds an `orders` table\n- Copies every order over\n- Leaves the old table until someone says it can go",
    diffs: [ordersSchema],
    checks: "pending",
  },
  {
    number: 43,
    title: "Dark mode for emails",
    days: 1,
    headRef: "feat/dark-emails",
    baseRef: "main",
    body: "Emails follow the reader’s color scheme.\n\nMost of our customers read them at 4 in the morning.",
    diffs: [emailTheme, emailReceipt],
    checks: "failing",
    comments: [
      {
        from: "biscuit",
        body: "The refund email is still white. I have very sensitive eyes.",
      },
    ],
  },
  {
    number: 18,
    title: "Weekly nap chart",
    repository: "nap-tracker",
    days: 0.12,
    headRef: "feat/weekly-naps",
    body: "Shows how long each day’s naps were, so a lazy Sunday finally counts for something.",
    diffs: [weeklyNaps],
    checks: "passing",
    reviewDecision: "APPROVED",
    comments: [
      { from: "mochi", body: "Looks good. Could be a longer Tuesday." },
    ],
  },
  {
    number: 45,
    title: "Ship express orders the same day",
    author: "biscuit",
    days: 0.3,
    headRef: "feat/same-day",
    body: "Express orders placed before noon leave the same day.\n\nCould you check the free shipping rule? I touched the lines next to it.",
    diffs: [shippingFix, shippingTest],
    checks: "passing",
    reviewDecision: "REVIEW_REQUIRED",
  },
  ...(
    [
      [41, "Show how many cans are left", 1, "feat/stock", stockBadge],
      [39, "Search cans by flavor", 3, "feat/search", stockBadge],
      [37, "Move CI to Bun", 4, "feat/bun", ordersSchema],
    ] as const
  ).map(
    ([number, title, days, headRef, diff]): Pull => ({
      number,
      title,
      state: "merged",
      days,
      headRef,
      body: `${title}.`,
      diffs: [diff],
      checks: "passing",
      reviewDecision: "APPROVED",
    })
  ),
]

function urlOf({ repository = "tuna-shop", number }: Pull): string {
  return `https://github.com/tuna-shop/${repository}/pull/${number}`
}

function sum(diffs: readonly FileDiff[], key: "added" | "removed"): number {
  return diffs.reduce((total, diff) => total + diff[key], 0)
}

function summarize(pull: Pull): Summary {
  const { repository = "tuna-shop", state = "open", diffs } = pull
  const at = iso(ago(pull.days))
  return {
    number: pull.number,
    title: pull.title,
    url: urlOf(pull),
    state,
    repository: `tuna-shop/${repository}`,
    author: person(pull.author ?? LOGIN),
    body: pull.body,
    createdAt: iso(ago(pull.days + 0.5)),
    updatedAt: pull.changedAt ?? at,
    mergedAt: state === "merged" ? at : null,
    closedAt: state === "merged" ? at : null,
    additions: sum(diffs, "added"),
    deletions: sum(diffs, "removed"),
    changedFiles: diffs.length,
    baseRef: pull.baseRef ?? "main",
    headRef: pull.headRef,
    headSha: `demo${pull.number}`,
    isFork: false,
    reviewDecision: pull.reviewDecision ?? null,
    mergeable: pull.mergeable ?? "mergeable",
    checks: pull.checks ?? null,
  }
}

const summaries = pulls.map(summarize)
const isDone = ({ state }: Summary) => state === "merged" || state === "closed"

export const inbox: z.input<typeof pullRequestInboxSchema> = {
  login: LOGIN,
  review: summaries.filter(({ author }) => author?.login !== LOGIN),
  mine: summaries.filter(
    (pull) => pull.author?.login === LOGIN && !isDone(pull)
  ),
  assigned: [],
  watching: [],
  closed: summaries.filter(isDone),
}

export const isOpened = (headRef: string) =>
  pulls.some((pull) => pull.headRef === headRef)

/** Opens a pull request, which lasts until the page is closed. */
export function openPull(
  pull: Pick<
    Pull,
    "title" | "body" | "headRef" | "repository" | "state" | "diffs"
  >
): string {
  const known = pulls.find(({ headRef }) => headRef === pull.headRef)
  if (known) return urlOf(known)
  const opened: Pull = {
    ...pull,
    number: Math.max(...pulls.map(({ number }) => number)) + 1,
    days: 0,
    checks: "pending",
  }
  pulls.unshift(opened)
  inbox.mine.unshift(summarize(opened))
  return urlOf(opened)
}

function find(url: unknown): Pull {
  const pull = pulls.find((each) => urlOf(each) === url)
  if (!pull) throw new Error("The demo only has the pull requests it lists.")
  return pull
}

export function summaryOf(url: unknown): Summary {
  return summarize(find(url))
}

export function patchOf(url: unknown): string {
  return toPatch(find(url).diffs)
}

export function detailOf(
  url: unknown
): z.input<typeof pullRequestDetailSchema> {
  const pull = find(url)
  const { isFork: _, checks, body, ...summary } = summarize(pull)
  const isMine = summary.author?.login === LOGIN
  const isOpen = summary.state === "open"
  const at = iso(ago(pull.days))
  return {
    ...summary,
    body: body ?? "",
    changedFiles: summary.changedFiles ?? 0,
    merging: {
      status: checks === "failing" ? "unstable" : "clean",
      methods: ["squash", "merge"],
      defaultMethod: "squash",
      requiredApprovals: 0,
      canMerge: isOpen,
      canBypass: false,
    },
    commitCount: 1,
    commits: [
      {
        sha: summary.headSha,
        headline: summary.title,
        at,
        author: person(summary.author?.login ?? LOGIN),
      },
    ],
    checks: ["Tests", "Types", "Lint"].map((name, index) => ({
      name,
      workflow: "CI",
      status:
        index > 0 || checks === "passing"
          ? "passed"
          : checks === "failing"
            ? "failed"
            : "running",
      url: null,
      startedAt: iso(ago(pull.days, 0.1)),
      completedAt: checks === "pending" && index === 0 ? null : at,
      isRequired: false,
    })),
    reviewers:
      pull.reviewDecision === "APPROVED"
        ? [
            {
              person: person("mochi"),
              state: "APPROVED",
              members: [],
              moreMembers: 0,
            },
          ]
        : [],
    timeline: (pull.comments ?? []).map(
      ({ from, body, isBot, at: sentAt }, index) => ({
        id: `${pull.number}-${index}`,
        kind: "comment",
        person: person(from, isBot),
        state: null,
        body,
        at: sentAt ?? at,
      })
    ),
    threads: [],
    files: pull.diffs.map(({ path, added, removed, change }) => ({
      path,
      additions: added,
      deletions: removed,
      change: change === "created" ? "ADDED" : "MODIFIED",
    })),
    labels: [],
    assignees: [],
    trunk: "main",
    stackedOn: null,
    canComment: true,
    attaches: "media",
    canEdit: isMine,
    canClose: false,
    canReopen: false,
    canManage: false,
    isMine,
  }
}

/** Makes the changes the demo has: a comment, and the description. */
export function editPull(url: unknown, change: PullRequestChange): void {
  const pull = find(url)
  const changedAt = iso(Date.now())
  if (change.kind === "body") {
    pull.body = change.body
  } else if (change.kind === "comment") {
    const { body } = change
    pull.comments = [
      ...(pull.comments ?? []),
      { from: LOGIN, body, at: changedAt },
    ]
  } else {
    throw new Error("The demo can’t change that.")
  }
  pull.changedAt = changedAt
  for (const list of [inbox.review, inbox.mine, inbox.closed]) {
    const index = list.findIndex((each) => each.url === url)
    if (index >= 0) list[index] = summarize(pull)
  }
}

/** Finds the pull requests chats ask for: a link, `#17` or a branch. */
export function lookUp(wanted: readonly string[]) {
  return wanted.flatMap((name) => {
    const pull = pulls.find((each) =>
      [urlOf(each), `#${each.number}`, each.headRef].includes(name)
    )
    if (!pull) return []
    const { number, title, url, state, baseRef, headRef, headSha, mergeable } =
      summarize(pull)
    const closedAt = state === "merged" ? iso(ago(pull.days)) : null
    return [
      {
        wanted: name,
        number,
        title,
        url,
        baseRef,
        headRef,
        headSha,
        mergeable,
        isMine: !pull.author,
        state,
        closedAt,
      },
    ]
  })
}

function contributions(): z.input<typeof githubActivitySchema>["days"] {
  const next = random(9)
  // GitHub's year starts on a Sunday, a bit more than 52 weeks ago.
  const today = new Date(now)
  const length = 52 * 7 + today.getDay() + 1
  return Array.from({ length }, (_, index) => {
    const date = new Date(now - (length - 1 - index) * 86_400_000)
    const isWeekend = date.getDay() % 6 === 0
    const isBusy = next() > (isWeekend ? 0.7 : 0.2)
    const count = isBusy ? Math.ceil(next() ** 2 * 18) : 0
    const level = count === 0 ? 0 : Math.min(4, Math.ceil(count / 4))
    return { date: date.toISOString().slice(0, 10), count, level }
  })
}

const days = contributions()

export const activity: z.input<typeof githubActivitySchema> = {
  login: LOGIN,
  total: days.reduce((total, { count }) => total + count, 0),
  days,
  pullRequests: [...inbox.mine, ...inbox.closed]
    .slice(0, 6)
    .map(({ number, title, url, state, repository, mergeable, createdAt }) => ({
      number,
      title,
      url,
      state,
      repository,
      mergeable,
      createdAt,
    })),
}
