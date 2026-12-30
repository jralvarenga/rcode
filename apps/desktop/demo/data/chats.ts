import type { AgentTool, FileDiff } from "@/models/agents/session"
import type { ChangeRecord } from "@/models/change-record"
import type { ChatModel, ChatTurn, ReplyPart } from "@/models/chat"

import { emailReceipt, emailTheme, inside, weeklyNaps } from "./diffs"
import { models } from "./models"
import {
  ago,
  EMAILS_TREE,
  MEOW_CLI,
  NAP_TRACKER,
  NAPS_TREE,
  now,
  ORDERS_TREE,
  SHIPPING_TREE,
  TUNA_SHOP,
} from "./projects"

/** The chat the demo opens with. */
export const OPEN_CHAT = "shipping"
export const OPEN_TABS = ["shipping", "checkout", "orders"]

const SECOND = 1000
const MINUTE = 60 * SECOND

type Step =
  | { text: string }
  | { thinking: string }
  | { tool: Pick<AgentTool, "kind" | "subject"> & Partial<AgentTool> }

/** Builds a reply that ended, with its steps a few seconds apart. */
function turn(
  id: string,
  startedAt: number,
  model: ChatModel,
  prompt: string,
  steps: readonly Step[],
  more: Partial<ChatTurn> = {}
): ChatTurn {
  const parts = steps.map((step, index): ReplyPart => {
    const time = {
      id: `${id}-${index}`,
      startedAt: startedAt + index * 4 * SECOND,
      endedAt: startedAt + (index + 1) * 4 * SECOND,
    }
    if ("text" in step) return { ...time, type: "text", text: step.text }
    if ("thinking" in step) {
      return { ...time, type: "thinking", text: step.thinking }
    }
    const tool: AgentTool = {
      id: time.id,
      status: "done",
      output: null,
      diffs: [],
      parentId: null,
      ...step.tool,
    }
    return { ...time, type: "tool", tool }
  })
  return {
    id,
    startedAt,
    endedAt: startedAt + steps.length * 4 * SECOND,
    prompt: {
      id: `${id}-prompt`,
      text: prompt,
      attachments: [],
      model,
      effort: "high",
      access: "full",
    },
    model,
    parts,
    status: "completed",
    // Nothing in the demo is summarized for the knowledge map.
    record: { skip: true } satisfies ChangeRecord,
    ...more,
  }
}

const read = (subject: string): Step => ({ tool: { kind: "read", subject } })
const edit = (diffs: FileDiff[]): Step[] =>
  diffs.map((diff) => ({
    tool: { kind: "edit", subject: diff.path, diffs: [diff] },
  }))
const run = (subject: string, output: string): Step => ({
  tool: { kind: "command", subject, output },
})

const naps = inside(NAPS_TREE, [weeklyNaps])
const emails = inside(EMAILS_TREE, [emailTheme, emailReceipt])

interface Row {
  id: string
  title: string
  folder: string | null
  updatedAt: number
  turns: ChatTurn[]
  worktree?: string
  branch?: string
  pullRequests?: number[]
  issue?: number
  isPinned?: boolean
  isUnread?: boolean
  settledAt?: number
}

const PULLS = "https://github.com/tuna-shop"

const rows: Row[] = [
  {
    id: "shipping",
    issue: 42,
    title: "Free shipping on 10 cans",
    folder: TUNA_SHOP,
    worktree: SHIPPING_TREE,
    branch: "fix/free-shipping",
    updatedAt: now - 2 * MINUTE,
    turns: [
      turn(
        "shipping-1",
        now - 6 * MINUTE,
        models.opus,
        "Where do we decide that an order ships for free?",
        [
          {
            tool: {
              kind: "search",
              subject: "free shipping",
              output: "src/cart/shipping.ts",
            },
          },
          read(`${SHIPPING_TREE}/src/cart/shipping.ts`),
          {
            text: "In `src/cart/shipping.ts`. `shippingFor` compares the cans in the cart with `FREE_SHIPPING_CANS`, which is 10. Checkout and the cart page both call it.",
          },
        ]
      ),
    ],
  },
  {
    id: "checkout",
    issue: 40,
    title: "Checkout takes 4 seconds",
    folder: TUNA_SHOP,
    updatedAt: now - 3 * MINUTE,
    turns: [],
  },
  {
    id: "orders",
    issue: 36,
    title: "Move orders to Postgres",
    folder: TUNA_SHOP,
    worktree: ORDERS_TREE,
    branch: "feat/orders-postgres",
    updatedAt: now - 4 * MINUTE,
    turns: [],
  },
  {
    id: "emails",
    title: "Dark mode for emails",
    folder: TUNA_SHOP,
    worktree: EMAILS_TREE,
    branch: "feat/dark-emails",
    updatedAt: now - 48 * MINUTE,
    turns: [
      turn(
        "emails-1",
        now - 49 * MINUTE,
        models.codex,
        "Give every email template a dark mode.",
        [
          read(`${EMAILS_TREE}/emails/receipt.tsx`),
          ...edit(emails),
          {
            text: "The receipt is done, and its colors live in `emails/theme.ts` now. Want me to do the welcome and refund emails next?",
          },
        ],
        { changes: [emailTheme, emailReceipt] }
      ),
    ],
  },
  {
    id: "weekly-naps",
    title: "Weekly nap chart",
    folder: NAP_TRACKER,
    worktree: NAPS_TREE,
    branch: "feat/weekly-naps",
    pullRequests: [18],
    updatedAt: ago(0, 3),
    isUnread: true,
    turns: [
      turn(
        "naps-1",
        ago(0, 3),
        models.opus,
        "Add a chart with how much I napped on each day of the week, and open a PR.",
        [
          read(`${NAPS_TREE}/src/naps/nap.ts`),
          ...edit(naps),
          run("bun test", "14 pass\n0 fail"),
          run(
            "gh pr create --fill",
            "https://github.com/tuna-shop/nap-tracker/pull/18"
          ),
          {
            text: "The chart is in, and [the pull request](https://github.com/tuna-shop/nap-tracker/pull/18) is open.\n\nSunday wins with 6 hours 40 minutes. Tuesday is low because of the vacuum cleaner.",
          },
        ],
        { changes: [weeklyNaps] }
      ),
    ],
  },
  {
    id: "meow-errors",
    title: "Meow back the exit code",
    folder: MEOW_CLI,
    branch: "main",
    updatedAt: ago(1, 2),
    turns: [
      turn(
        "meow-1",
        ago(1, 2),
        models.grok,
        "When a command fails, meow once for each point of its exit code. Is that a bad idea?",
        [
          {
            text: "It works up to about 5. `127` (command not found) would meow for two minutes.\n\nI’d meow once, and print the code:\n\n```sh\n$ meow run build\nmrrrow (exit 127)\n```",
          },
        ]
      ),
    ],
  },
  {
    id: "names",
    title: "Names for a new flavor",
    folder: null,
    updatedAt: ago(1, 6),
    turns: [
      turn(
        "names-1",
        ago(1, 6),
        models.opus,
        "We have a new flavor: smoked tuna with a bit of lemon. Three names?",
        [
          {
            text: "1. **Harbor Smoke**\n2. **Lemon Drift**\n3. **The Good Can**, which is what every cat will call it anyway",
          },
        ]
      ),
    ],
  },
  ...[
    ["stock", "Show how many cans are left", 2, 41],
    ["search", "Search cans by flavor", 4, 39],
    ["bun", "Move CI to Bun", 5, 37],
  ].map(
    ([id, title, days, number]): Row => ({
      id: String(id),
      title: String(title),
      folder: TUNA_SHOP,
      branch: `feat/${id}`,
      pullRequests: [Number(number)],
      updatedAt: ago(Number(days)),
      settledAt: ago(Number(days) - 1),
      turns: [
        turn(`${id}-1`, ago(Number(days)), models.opus, `${title}.`, [
          run("bun test", "212 pass\n0 fail"),
          { text: "Done, tested, and merged." },
        ]),
      ],
    })
  ),
]

/** The chats as `rcode.db` has them. */
export const savedChats = rows.map((row) => {
  const { turns, pullRequests, issue, ...chat } = row
  const repository = row.folder?.split("/").at(-1)
  const model = turns.at(-1)?.model
  return {
    worktree: null,
    branch: null,
    isPinned: false,
    isUnread: false,
    isWatching: false,
    archivedAt: null,
    settledAt: null,
    unsettledAt: null,
    delegation: null,
    status: "completed",
    ...chat,
    askedAt: row.updatedAt,
    pullRequests: pullRequests
      ? JSON.stringify(
          pullRequests.map((number) => ({
            url: `${PULLS}/${repository}/pull/${number}`,
          }))
        )
      : null,
    issues: issue
      ? JSON.stringify([`${PULLS}/${repository}/issues/${issue}`])
      : null,
    limit: null,
    data: JSON.stringify({
      queue: [],
      thread: model && { agent: model.agent, id: `demo-${row.id}` },
      context: { usedTokens: 38_400, maxTokens: 200_000, segments: [] },
    }),
    turns: turns.map((each) => JSON.stringify(each)),
  }
})
