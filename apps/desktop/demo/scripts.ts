import { ordersSchema, shippingFix, shippingTest } from "./data/diffs"
import { stepAnswers } from "./data/workflows"
import type { Script, Session } from "./session"

export const prompts = {
  shipping:
    "Orders of exactly 10 cans still pay for shipping. Fix it and add a test.",
  checkout:
    "Checkout takes 4 seconds. Have Codex profile the API and Grok look at the queries.",
  orders: "Move the orders to Postgres and clean up after yourself.",
} as const

const PROFILE_TASK =
  "Profile POST /api/checkout and say where the time goes. Don’t change anything."
const QUERIES_TASK =
  "Find the slowest queries behind checkout, and say what would fix each. Don’t change anything."

const shipping: Script = async (reply) => {
  await reply.think(
    "Ten cans should be enough on its own, so the comparison is the first thing to look at."
  )
  await reply.read("src/cart/shipping.ts")
  await reply.say(
    "Found it. The check is `cans > 10`, so 10 cans fall just short.\n"
  )
  await reply.edit(shippingFix)
  await reply.edit(shippingTest)
  await reply.run(
    "bun test src/cart",
    "src/cart/shipping.test.ts:\n(pass) 9 cans ship for 4\n(pass) 10 cans ship for 0\n(pass) 11 cans ship for 0\n\n 3 pass\n 0 fail",
    2600
  )
  await reply.say(
    "Orders of exactly 10 cans ship for free now. The tests cover 9, 10 and 11 cans, and all of them pass."
  )
  reply.suggest("Commit it and open a pull request")
}

const pullRequest: Script = async (reply) => {
  await reply.run(
    'git commit -am "Ship 10 cans for free"',
    "[fix/free-shipping 9c1d2ab] Ship 10 cans for free\n 2 files changed",
    1600
  )
  await reply.run("git push -u origin HEAD", "branch pushed", 1600)
  await reply.say(
    "Committed and pushed to `fix/free-shipping`. In the real app, `gh` would open the pull request here, and this chat would keep its link."
  )
}

const checkout: Script = async (reply) => {
  await reply.say(
    "I’ll split it in two, so both look at the same time. I’ll put the findings together when they’re back.\n"
  )
  await reply.delegate({
    title: "Profile the checkout API",
    task: PROFILE_TASK,
    target: { provider: "openai" },
    workspace: "worktree",
  })
  await reply.delegate({
    title: "Find the slow queries",
    task: QUERIES_TASK,
    target: { provider: "grok" },
    workspace: "shared",
  })
  await reply.say("Codex and Grok are on it.")
}

const profile: Script = async (reply) => {
  await reply.read("api/checkout.ts")
  await reply.run(
    "bun --cpu-prof api/checkout.ts",
    "total 4012ms\n  shipping rates  2140ms\n  stock queries   1630ms",
    6000
  )
  await reply.say(
    "Checkout takes 4.0 seconds. 2.1 of them wait for shipping rates, which are asked for one box at a time."
  )
}

const queries: Script = async (reply) => {
  await reply.search("select(", "api/checkout.ts\napi/orders.ts")
  await reply.read("api/checkout.ts")
  await reply.run(
    'psql -c "EXPLAIN ANALYZE SELECT * FROM stock WHERE can_id = 7"',
    "Seq Scan on stock (actual time=38.1..40.7 rows=1)",
    9000
  )
  await reply.say(
    "Stock is read once per can in the cart, and `stock.can_id` has no index. One query with an index does it in 6 ms."
  )
}

/** Says what the tasks found, the second time one of them ends. */
const findings: Script = async (reply) => {
  const isAll = /Codex/.test(reply.prompt) && /Grok/.test(reply.prompt)
  const isLast = isAll || reply.prompt.includes("Grok")
  if (!isLast) {
    await reply.say(
      "Codex is back: 2.1 of the 4 seconds go to shipping rates, asked for one box at a time. Grok is still on the queries."
    )
    return
  }
  await reply.say(
    "Both are back. Two things explain almost all of it:\n\n| Cause | Time | Fix |\n| --- | --- | --- |\n| Shipping rates, one box at a time | 2.1 s | Ask for them together |\n| Stock, one query per can | 1.6 s | One query and an index |\n\nWith both, checkout should take about 400 ms. Want me to start?"
  )
  reply.suggest("Yes, fix both")
}

const orders: Script = async (reply) => {
  await reply.edit(ordersSchema)
  await reply.run(
    "bun run migrate:orders",
    "copied 48210 orders\n48210 of 48210 match",
    2400
  )
  await reply.say(
    "All 48,210 orders are across, and the counts match. The old table is the last thing left.\n"
  )
  const isAllowed = await reply.ask(
    'psql -c "DROP TABLE orders_old"',
    "This can delete data or tables in a database.",
    "DROP TABLE"
  )
  await reply.say(
    isAllowed
      ? "Dropped `orders_old`. The orders live in Postgres now."
      : "I left `orders_old` alone. The orders live in Postgres now, and the old table is yours to delete."
  )
}

const greeting: Script = async (reply) => {
  await reply.think("Someone is trying the demo. Better to say what this is.")
  await reply.say(
    "This is rcode’s real interface, running in your browser. There’s no agent behind it, so I can’t work on that one.\n\nIn the app, this same message goes to Claude Code, Codex or Grok Build on your own computer, on the plan you already have. Look around meanwhile: the pull requests, the terminal (`⌘J`) and Settings all open."
  )
}

/** The texts rcode asks an agent for when someone commits. */
const commitMessage: Script = (reply) =>
  reply.say(
    JSON.stringify(
      reply.prompt.includes("shipping.ts")
        ? { subject: "Ship 10 cans for free", body: "" }
        : { subject: "Update the shop", body: "" }
    )
  )

const pullRequestText: Script = (reply) =>
  reply.say(
    JSON.stringify(
      reply.prompt.includes("shipping.ts")
        ? {
            title: "Ship 10 cans for free",
            body: "## Summary\n\n- Orders of exactly 10 cans ship for free\n\n## Testing\n\n- `bun test src/cart`, with 9, 10 and 11 cans",
          }
        : { title: "Update the shop", body: "## Summary\n\n- Small changes" }
    )
  )

export function findScript(session: Session, prompt: string): Script {
  if (prompt.startsWith("Write a git commit message.")) return commitMessage
  if (prompt.startsWith("Write a pull request.")) return pullRequestText
  if (prompt.includes(prompts.shipping)) return shipping
  if (prompt.includes(prompts.checkout)) return checkout
  if (prompt.includes(prompts.orders)) return orders
  if (prompt.includes("[Task update")) return findings
  if (prompt.includes(PROFILE_TASK)) return profile
  if (prompt.includes(QUERIES_TASK)) return queries
  const step = stepAnswers.find(([start]) => prompt.includes(start))
  if (step) return (reply) => reply.say(step[1])
  if (session.chatId === "shipping" && /pull request|commit/i.test(prompt)) {
    return pullRequest
  }
  return greeting
}
