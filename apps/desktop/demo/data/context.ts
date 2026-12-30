import type { z } from "zod"

import type { contextGraphSchema } from "@/lib/context/graph"

import { NAP_TRACKER, TUNA_SHOP } from "./projects"

type Graph = z.input<typeof contextGraphSchema>

const areas: Record<string, [string, string, string][]> = {
  Checkout: [
    [
      "fix",
      "Free shipping starts at 10 cans",
      "Orders of exactly 10 cans used to pay for shipping.",
    ],
    [
      "feature",
      "Express orders leave the same day",
      "Orders placed before noon ship that day.",
    ],
    [
      "fix",
      "Checkout keeps the cart after an error",
      "A failed payment no longer empties the cart.",
    ],
    [
      "change",
      "Prices show in the shopper’s currency",
      "Totals follow the country of the address.",
    ],
  ],
  Catalog: [
    [
      "feature",
      "Cans left on each page",
      "Under 5 cans, the page says how many are left.",
    ],
    [
      "feature",
      "Search by flavor",
      "Search looks at the flavor before the name.",
    ],
    [
      "docs",
      "How to add a flavor",
      "Lists the photos and texts a flavor needs.",
    ],
  ],
  Orders: [
    [
      "refactor",
      "Orders live in Postgres",
      "Copied every order from the old file.",
    ],
    ["fix", "Refunds count once", "A double click no longer refunds twice."],
    [
      "decision",
      "Orders are never deleted",
      "Canceled ones stay, with their reason.",
    ],
  ],
  Emails: [
    [
      "feature",
      "Dark mode for receipts",
      "The receipt follows the reader’s color scheme.",
    ],
    [
      "change",
      "One place for email colors",
      "Every template reads the same theme.",
    ],
  ],
  Tooling: [
    ["chore", "Move CI to Bun", "Tests take 40 seconds instead of 3 minutes."],
    ["chore", "One formatter", "Biome checks and formats every file."],
  ],
}

const nodes = Object.entries(areas).flatMap(([area, features], community) =>
  features.map(([kind, label, summary], index) => ({
    id: `${area}-${index}`,
    label,
    kind,
    summary,
    community,
    community_name: area,
  }))
)

const link = (source: string, target: string) => ({
  source,
  target,
  relation: "follows",
})

export const graph: Graph = {
  nodes,
  links: [
    ...nodes.flatMap(({ id, community }, index) => {
      const next = nodes[index + 1]
      return next?.community === community ? [link(id, next.id)] : []
    }),
    link("Checkout-0", "Checkout-3"),
    link("Checkout-1", "Orders-0"),
    link("Orders-0", "Orders-2"),
    link("Catalog-0", "Orders-0"),
    link("Emails-0", "Checkout-1"),
    link("Tooling-0", "Checkout-0"),
  ],
}

export const maps = [
  { id: "tuna-shop", name: "tuna-shop", folders: [TUNA_SHOP] },
  { id: "nap-tracker", name: "nap-tracker", folders: [NAP_TRACKER] },
].map((map) => ({
  ...map,
  features: nodes.length,
  changes: nodes.length * 2,
  pendingSummaries: [],
  pullRequests: 9,
  nodes: nodes.length,
  graphRevision: 1,
}))

export function noteOf(id: unknown): string {
  const node = nodes.find((each) => each.id === id)
  return node ? `# ${node.label}\n\n${node.summary}` : ""
}
