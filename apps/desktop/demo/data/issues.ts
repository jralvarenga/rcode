import type { z } from "zod"

import type {
  IssueChange,
  issueAccountSchema,
  issueDetailSchema,
  issueInboxSchema,
  issueSummarySchema,
} from "@/models/issue"

import { LOGIN } from "./github"
import { ago } from "./projects"

type Summary = z.input<typeof issueSummarySchema>
type Detail = z.input<typeof issueDetailSchema>

const iso = (time: number) => new Date(time).toISOString()
const person = (login: string) => ({
  login,
  id: null,
  avatarUrl: null,
  isBot: false,
})

const OPEN = { category: "open", name: "Open", color: null } as const
const CLOSED = { category: "closed", name: "Closed", color: null } as const
const labels = {
  bug: { name: "bug", id: null, color: "d73a4a" },
  shipping: { name: "shipping", id: null, color: "0e8a16" },
  performance: { name: "performance", id: null, color: "fbca04" },
  idea: { name: "idea", id: null, color: "a2eeef" },
}

interface Issue {
  key: number
  title: string
  repository?: string
  author?: string
  isMine?: boolean
  isClosed?: boolean
  days: number
  labels: (keyof typeof labels)[]
  body: string
  comments?: { from: string; body: string }[]
  pullRequest?: { number: number; title: string }
}

const issues: Issue[] = [
  {
    key: 42,
    title: "10 cans still pay for shipping",
    author: "biscuit",
    isMine: true,
    days: 0.2,
    labels: ["bug", "shipping"],
    body: "The cart says **free shipping from 10 cans**. I ordered exactly 10 and paid 4.\n\n1. Put 10 cans in the cart\n2. Open checkout\n3. Shipping is 4, and it should be 0\n\n11 cans work.",
    comments: [
      { from: "mochi", body: "Same here. I bought an 11th can out of spite." },
    ],
  },
  {
    key: 40,
    title: "Checkout takes 4 seconds",
    author: "mochi",
    isMine: true,
    days: 1,
    labels: ["performance"],
    body: "By the time it opens, I’ve fallen asleep.\n\nIt’s slower the more kinds of tuna there are in the cart.",
  },
  {
    key: 36,
    title: "Orders belong in a database",
    isMine: true,
    days: 3,
    labels: ["idea"],
    body: "They’re in a JSON file, and it’s 90 MB.",
    pullRequest: { number: 44, title: "Move orders to Postgres" },
  },
  {
    key: 17,
    title: "Count naps that cross midnight",
    repository: "nap-tracker",
    days: 2,
    labels: ["bug"],
    body: "A nap from 23:00 to 02:00 counts as minus 21 hours.",
  },
  {
    key: 9,
    title: "Hiss at deprecated flags",
    repository: "meow-cli",
    days: 6,
    labels: ["idea"],
    body: "A quiet hiss. Not every time.",
  },
  {
    key: 38,
    title: "Emails are too bright at 4 in the morning",
    author: "biscuit",
    isMine: true,
    isClosed: true,
    days: 2,
    labels: ["bug"],
    body: "My pupils were very large when I opened it.",
    pullRequest: { number: 43, title: "Dark mode for emails" },
  },
]

const HOST = { tracker: "github", host: "github.com" } as const

export const issueAccounts: z.input<typeof issueAccountSchema>[] = [
  { ...HOST, login: LOGIN },
]

const placeOf = ({ repository = "tuna-shop" }: Issue) =>
  `tuna-shop/${repository}`

function detail(issue: Issue): Detail {
  const at = iso(ago(issue.days))
  return {
    ...HOST,
    place: placeOf(issue),
    key: String(issue.key),
    url: `https://github.com/${placeOf(issue)}/issues/${issue.key}`,
    title: issue.title,
    author: person(issue.author ?? LOGIN),
    state: issue.isClosed ? CLOSED : OPEN,
    createdAt: iso(ago(issue.days + 1)),
    updatedAt: at,
    closedAt: issue.isClosed ? at : null,
    assignees: issue.isMine ? [person(LOGIN)] : [],
    labels: issue.labels.map((name) => labels[name]),
    commentCount: issue.comments?.length ?? 0,
    priority: null,
    dueAt: null,
    body: issue.body,
    format: "markdown",
    comments: (issue.comments ?? []).map(({ from, body }, index) => ({
      id: `${issue.key}-${index}`,
      person: person(from),
      body,
      at,
      isInternal: false,
      reactions: [],
    })),
    olderComments: null,
    reactions: [],
    events: [],
    linkedPullRequests: issue.pullRequest
      ? [
          {
            title: issue.pullRequest.title,
            url: `https://github.com/tuna-shop/tuna-shop/pull/${issue.pullRequest.number}`,
            state: issue.pullRequest.number === 44 ? "draft" : "open",
          },
        ]
      : [],
    states: [OPEN, CLOSED],
    permissions: {
      edit: true,
      state: true,
      comment: true,
      labels: true,
      assignees: true,
      react: false,
    },
    hasOneAssignee: false,
    hasPriority: false,
    schedule: { start: false, due: false, estimate: false },
    startAt: null,
    estimateMinutes: null,
    commentsInternally: false,
    attaches: "media",
  }
}

const details = issues.map(detail)

export function issueOf(url: unknown): Detail {
  const found = details.find((each) => each.url === url)
  if (!found) throw new Error("The demo only has the issues it lists.")
  return found
}

export function issueInbox(): z.input<typeof issueInboxSchema> {
  const isMine = ({ assignees }: Summary) =>
    assignees.some(({ login }) => login === LOGIN)
  const open = details.filter(({ state }) => state.category === "open")
  return {
    login: LOGIN,
    notice: null,
    assigned: open.filter(isMine),
    created: open.filter((issue) => !isMine(issue)),
    involved: [],
    others: [],
    closed: details.filter(({ state }) => state.category === "closed"),
  }
}

export const issueChoices = () => ({
  people: [LOGIN, "biscuit", "mochi"].map(person),
  labels: Object.values(labels),
})

/** Changes an issue until the page is closed. */
export function editIssue(url: unknown, change: IssueChange): void {
  const issue = issueOf(url)
  issue.updatedAt = iso(Date.now())
  switch (change.kind) {
    case "title":
      issue.title = change.title
      break
    case "body":
      issue.body = change.body
      break
    case "state":
      issue.state = change.name === CLOSED.name ? CLOSED : OPEN
      issue.closedAt =
        issue.state === CLOSED ? (issue.updatedAt as string) : null
      break
    case "label": {
      const label = Object.values(labels).find(({ name }) => name === change.id)
      issue.labels = issue.labels.filter(({ name }) => name !== change.id)
      if (change.add && label) issue.labels.push(label)
      break
    }
    case "assignee":
      issue.assignees = issue.assignees.filter(
        ({ login }) => login !== change.id
      )
      if (change.add) issue.assignees.push(person(change.id))
      break
    case "comment":
      issue.comments.push({
        id: crypto.randomUUID(),
        person: person(LOGIN),
        body: change.body,
        at: iso(Date.now()),
        isInternal: false,
        reactions: [],
      })
      issue.commentCount = issue.comments.length
      break
    default:
      throw new Error("The demo can’t change that.")
  }
}
