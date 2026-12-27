import { expect, test } from "bun:test"
import {
  composerTrigger,
  modeMentions,
  normalizeIconSpace,
  readTokens,
  splitReferences,
  storeIconSpace,
  toToken,
} from "@/lib/chat/mentions"
import type { Mention } from "@/models/chat"

test("opens file, skill and command search at the caret", () => {
  expect(composerTrigger("read @src/fo.ts", 12)).toEqual({
    kind: "files",
    query: "src/fo",
    start: 5,
    end: 15,
  })
  expect(composerTrigger("$figma", 6)?.kind).toBe("skills")
  expect(composerTrigger(" /pl", 4)?.kind).toBe("commands")
  expect(composerTrigger("dev@example", 11)).toBeUndefined()
  expect(composerTrigger("run /usr", 8)).toBeUndefined()
})

test("saves the mode and preserves the actual workspace path and skill name", () => {
  const file = {
    kind: "file",
    id: "Docs/Release Notes.md",
    name: "Docs/Release Notes.md",
  } satisfies Mention
  const skill = {
    kind: "skill",
    id: "figma:review",
    name: "figma:review",
    agent: "openai",
  } satisfies Mention
  const picked = [modeMentions.plan, file, skill]
  const text = picked.map(toToken).join(" ")
  const sent = readTokens(text, picked)
  expect(sent).toEqual({
    text: "@Docs/Release Notes.md $figma:review",
    mode: "plan",
    mentions: [file, skill],
  })
  expect(
    splitReferences(sent.text, sent.mentions).flatMap(
      ({ mention }) => mention ?? []
    )
  ).toEqual([file, skill])
})

test("a partial reference in a queued edit does not include the original file", () => {
  const file = { kind: "file", id: "a.ts", name: "a.ts" } satisfies Mention
  expect(splitReferences("@a.tsx", [file])).toEqual([
    { text: "@a.tsx", offset: 0 },
  ])
})

test("keeps old plugin references when reopening a draft with adjacent icons", () => {
  const plugin = {
    kind: "plugin",
    id: "browser",
    name: "built-in-browser",
  } satisfies Mention
  const legacy = "\u2007\u2007\u2007"
  const firstSpacing = "WW\u2060"
  const draft = `${legacy}Plan ${firstSpacing}${plugin.name} check the page`
  expect(normalizeIconSpace(draft)).toBe(
    `${toToken(modeMentions.plan)} ${toToken(plugin)} check the page`
  )
  expect(normalizeIconSpace(draft)).toHaveLength(draft.length)
  expect(readTokens(draft, [modeMentions.plan, plugin])).toEqual({
    mode: "plan",
    text: "@built-in-browser check the page",
    mentions: [plugin],
  })
})

test("keeps measurement glyphs out of saved drafts", () => {
  const displayed = toToken(modeMentions.plan)
  const stored = storeIconSpace(displayed)
  expect(stored).toBe("\u2003\u2003\u2060Plan")
  expect(normalizeIconSpace(stored)).toBe(displayed)
})
