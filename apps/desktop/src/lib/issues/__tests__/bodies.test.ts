import { describe, expect, test } from "bun:test"

import { canRewrite, fromMarkdown, toMarkdown } from "@/lib/issues/bodies"

const page = [
  "## Steps",
  "",
  "1. Open **Settings**",
  "2. Click `Save`",
  "",
  "- [ ] Test it",
  "- [x] Fix it",
  "",
  "> Seen on [staging](https://example.com/a)",
  "",
  "```ts",
  "const a = 1",
  "```",
  "",
  "| A | B |",
  "| --- | --- |",
  "| 1 | 2 |",
].join("\n")

/** A Jira document around some nodes. */
function document(...content: unknown[]): string {
  return JSON.stringify({ version: 1, type: "doc", content })
}

describe("bodies", () => {
  test("gives Jira's text back as it was written", () => {
    expect(toMarkdown(fromMarkdown(page, "adf"), "adf")).toBe(page)
  })

  test("keeps Markdown as it is, with one kind of line end", () => {
    expect(fromMarkdown(page, "markdown")).toBe(page)
    expect(toMarkdown("a\r\nb", "markdown")).toBe("a\nb")
  })

  test("writes nothing for an empty text", () => {
    expect(fromMarkdown("  ", "adf").trim()).toBe("")
    expect(toMarkdown("", "adf")).toBe("")
  })

  test("escapes what Jira shows as it is", () => {
    const text = document({
      type: "paragraph",
      content: [{ type: "text", text: "# not a *title*" }],
    })
    expect(toMarkdown(text, "adf")).toBe("\\# not a \\*title\\*")
  })

  test("won't rewrite what Markdown would lose", () => {
    const mention = document({
      type: "paragraph",
      content: [{ type: "mention", attrs: { text: "@Sam" } }],
    })
    expect(toMarkdown(mention, "adf")).toBe("@Sam")
    expect(canRewrite(mention, "adf")).toBe(false)
    expect(canRewrite(fromMarkdown(page, "adf"), "adf")).toBe(true)
    expect(canRewrite("anything", "markdown")).toBe(true)
  })

  test("reads a date without a time in its own day", () => {
    const text = document({
      type: "paragraph",
      content: [{ type: "date", attrs: { timestamp: "1767225600000" } }],
    })
    expect(toMarkdown(text, "adf")).toBe("2026-01-01")
  })
})
