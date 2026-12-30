import type { Project } from "@/models/project"
import type { Worktree } from "@/models/worktree"

export const HOME = "/Users/you"
export const TUNA_SHOP = `${HOME}/code/tuna-shop`
export const NAP_TRACKER = `${HOME}/code/nap-tracker`
export const MEOW_CLI = `${HOME}/code/meow-cli`

const DAY = 86_400_000
export const now = Date.now()
export const ago = (days: number, hours = 0) =>
  now - days * DAY - hours * 3_600_000

export const projects: Project[] = [
  {
    id: "tuna-shop",
    name: "tuna-shop",
    icon: { kind: "symbol", name: "store", color: "violet" },
    folders: [TUNA_SHOP],
    scripts: [
      { id: "dev", name: "Dev server", command: "bun dev" },
      {
        id: "install",
        name: "Install",
        command: "bun install",
        runsInWorktrees: true,
      },
    ],
    createdAt: ago(120),
  },
  {
    id: "nap-tracker",
    name: "nap-tracker",
    icon: { kind: "symbol", name: "moon", color: "blue" },
    folders: [NAP_TRACKER],
    createdAt: ago(80),
  },
  {
    id: "meow-cli",
    name: "meow-cli",
    icon: { kind: "symbol", name: "terminal", color: "red" },
    folders: [MEOW_CLI],
    createdAt: ago(40),
  },
]

export const descriptions: Record<string, string> = {
  [TUNA_SHOP]: `# tuna-shop

An online shop that sells canned tuna to cats, and to the people they live with.

- **Web:** React, in \`src/\`
- **API:** Hono on Bun, in \`api/\`
- **Database:** Postgres through Drizzle

Orders of 10 cans or more ship for free.
`,
  [NAP_TRACKER]: `# nap-tracker

Counts naps. A good day has nine.
`,
  [MEOW_CLI]: `# meow-cli

Translates error messages into meows, and back.
`,
}

/** The branch each checkout is on. The person can change it. */
export const checkedOut = new Map<string, string>([
  [TUNA_SHOP, "main"],
  [NAP_TRACKER, "main"],
  [MEOW_CLI, "main"],
])

export const branches: Record<string, string[]> = {
  [TUNA_SHOP]: [
    "main",
    "fix/free-shipping",
    "feat/orders-postgres",
    "feat/dark-emails",
  ],
  [NAP_TRACKER]: ["main", "feat/weekly-naps"],
  [MEOW_CLI]: ["main"],
}

export function mainFolder(folder: string): string {
  const name = /\/worktrees\/([^/]+)\//.exec(folder)?.[1]
  return name ? `${HOME}/code/${name}` : folder
}

export function worktreePath(folder: string, name: string): string {
  const repository = mainFolder(folder).split("/").at(-1)
  return `${HOME}/.rcode/worktrees/${repository}/${name}`
}

function worktree(
  folder: string,
  branch: string,
  subject: string,
  isMain = false
): Worktree {
  return {
    path: folder,
    folder,
    branch,
    head: "4be1f0c",
    isMain,
    isCurrent: isMain,
    isLocked: false,
    isMissing: false,
    committedAt: ago(0, 5),
    subject,
  }
}

export const SHIPPING_TREE = worktreePath(TUNA_SHOP, "free-shipping")
export const ORDERS_TREE = worktreePath(TUNA_SHOP, "orders-postgres")
export const EMAILS_TREE = worktreePath(TUNA_SHOP, "dark-emails")
export const NAPS_TREE = worktreePath(NAP_TRACKER, "weekly-naps")

export const worktrees: Record<string, Worktree[]> = {
  [TUNA_SHOP]: [
    worktree(TUNA_SHOP, "main", "Show how many cans are left", true),
    worktree(SHIPPING_TREE, "fix/free-shipping", "Name the shipping rule"),
    worktree(ORDERS_TREE, "feat/orders-postgres", "Add the orders table"),
    worktree(EMAILS_TREE, "feat/dark-emails", "Share the email colors"),
  ],
  [NAP_TRACKER]: [
    worktree(NAP_TRACKER, "main", "Round naps to the minute", true),
    worktree(NAPS_TREE, "feat/weekly-naps", "Group naps by week"),
  ],
  [MEOW_CLI]: [
    worktree(MEOW_CLI, "main", "Meow in uppercase for fatals", true),
  ],
}

for (const tree of Object.values(worktrees).flat()) {
  if (tree.branch) checkedOut.set(tree.folder, tree.branch)
}

/** Adds a worktree, as `git worktree add` would. */
export function addWorktree(
  folder: string,
  branch: string,
  name: string | null
): Worktree {
  const root = mainFolder(folder)
  const slug = (name || branch).replaceAll("/", "-")
  const added = worktree(worktreePath(folder, slug), branch, "Start here")
  worktrees[root] = [...(worktrees[root] ?? []), added]
  branches[root] = [...new Set([...(branches[root] ?? []), branch])]
  checkedOut.set(added.folder, branch)
  return added
}

export const files = [
  "PROJECT.md",
  "package.json",
  "api/checkout.ts",
  "api/orders.ts",
  "db/schema.ts",
  "emails/receipt.tsx",
  "emails/theme.ts",
  "src/cart/shipping.ts",
  "src/cart/shipping.test.ts",
  "src/cart/total.ts",
  "src/pages/checkout.tsx",
]
