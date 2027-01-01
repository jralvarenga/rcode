import type { FileDiff } from "@/models/agents/session"

/** Reads a diff from lines with `+`, `-` or a space in front. */
export function diff(
  path: string,
  start: number,
  text: string,
  change: FileDiff["change"] = "edited"
): FileDiff {
  const lines = text.replace(/^\n|\n$/g, "").split("\n")
  const count = (mark: string) =>
    lines.filter((line) => line.startsWith(mark)).length
  return {
    path,
    change,
    lines,
    starts: [start],
    added: count("+"),
    removed: count("-"),
    isBinary: false,
  }
}

/** Writes diffs as the patch git would, for the Changes view and reviews. */
export function toPatch(diffs: readonly FileDiff[]): string {
  return diffs
    .map(({ path, lines, starts: [start = 1], added, removed, change }) => {
      const same = lines.length - added - removed
      const isNew = change === "created"
      return [
        `diff --git a/${path} b/${path}`,
        ...(isNew ? ["new file mode 100644"] : []),
        `--- ${isNew ? "/dev/null" : `a/${path}`}`,
        `+++ b/${path}`,
        `@@ -${isNew ? "0,0" : `${start},${same + removed}`} +${start},${same + added} @@`,
        ...lines,
        "",
      ].join("\n")
    })
    .join("")
}

/** The same diffs with whole paths, as agents report them. */
export function inside(folder: string, diffs: readonly FileDiff[]): FileDiff[] {
  return diffs.map((each) => ({ ...each, path: `${folder}/${each.path}` }))
}

export const shippingFix = diff(
  "src/cart/shipping.ts",
  1,
  `
 import type { Cart } from "./cart"
 
 export const FREE_SHIPPING_CANS = 10
 
 export function shippingFor(cart: Cart): number {
-  if (cart.cans > FREE_SHIPPING_CANS) return 0
+  if (cart.cans >= FREE_SHIPPING_CANS) return 0
   return cart.isExpress ? 9 : 4
 }`
)

export const shippingTest = diff(
  "src/cart/shipping.test.ts",
  1,
  `
+import { expect, test } from "bun:test"
+
+import { shippingFor } from "./shipping"
+
+test.each([
+  [9, 4],
+  [10, 0],
+  [11, 0],
+])("%i cans ship for %i", (cans, price) => {
+  expect(shippingFor({ cans, isExpress: false })).toBe(price)
+})`,
  "created"
)

export const ordersSchema = diff(
  "db/schema.ts",
  18,
  `
 export const cans = pgTable("cans", {
   id: uuid().primaryKey().defaultRandom(),
   flavor: text().notNull(),
 })
+
+export const orders = pgTable("orders", {
+  id: uuid().primaryKey().defaultRandom(),
+  cat: text().notNull(),
+  cans: integer().notNull(),
+  placedAt: timestamp().notNull().defaultNow(),
+})`
)

export const emailTheme = diff(
  "emails/theme.ts",
  1,
  `
+export const theme = {
+  light: { page: "white", text: "black" },
+  dark: { page: "black", text: "white" },
+}`,
  "created"
)

export const emailReceipt = diff(
  "emails/receipt.tsx",
  4,
  `
 export function Receipt({ order }: Props) {
   return (
-    <Html>
-      <Body style={{ background: "white" }}>
+    <Html data-color-scheme="light dark">
+      <Body className="email-page">
         <Heading>Your tuna is on its way</Heading>`
)

export const weeklyNaps = diff(
  "src/naps/week.ts",
  1,
  `
+import type { Nap } from "./nap"
+
+/** Adds up the minutes slept on each day of a week. */
+export function napsByDay(naps: readonly Nap[]): number[] {
+  const days = Array.from({ length: 7 }, () => 0)
+  for (const { startedAt, minutes } of naps) {
+    const day = startedAt.getDay()
+    days[day] = (days[day] ?? 0) + minutes
+  }
+  return days
+}`,
  "created"
)

export const stockBadge = diff(
  "src/pages/can.tsx",
  21,
  `
       <h1>{can.flavor}</h1>
-      <p>In stock</p>
+      <p>{can.left > 5 ? "In stock" : \`Only \${can.left} left\`}</p>
       <AddToCart can={can} />`
)
