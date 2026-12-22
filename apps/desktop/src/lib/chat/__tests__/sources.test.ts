import { expect, test } from "bun:test"

import {
  describeSource,
  isCitation,
  listSources,
  parseFileLink,
  parseFileMention,
} from "@/lib/chat/sources"
import type { ReplyPart } from "@/models/chat"

const text = (text: string): ReplyPart => ({
  type: "text",
  id: text,
  text,
  startedAt: 0,
})
const web = (subject: string): ReplyPart => ({
  type: "tool",
  id: subject,
  startedAt: 0,
  tool: {
    id: subject,
    kind: "web",
    subject,
    status: "done",
    output: null,
    diffs: [],
    parentId: null,
  },
})

test("tells a mark for a source from words that link", () => {
  const url = "https://www.example.com/a"
  for (const mark of ["1", "[2]", "source", "example.com", url]) {
    expect(isCitation(mark, url)).toBe(true)
  }
  expect(isCitation("the guide", url)).toBe(false)
  expect(isCitation("1", "mailto:a@example.com")).toBe(false)
})

test("lists each page once, with its title when there is one", () => {
  const sources = listSources([
    web("https://a.com/x"),
    web("how to do it"),
    text(
      "See [1](https://a.com/x#part), [**The** guide](https://a.com/x/) and https://b.org/w_(y). `https://no.com`\n```\nhttps://no.com\n```"
    ),
  ])
  expect(sources).toEqual([
    { url: "https://a.com/x", title: "The guide" },
    { url: "https://b.org/w_(y)", title: undefined },
  ])
  expect(sources.map(describeSource)).toEqual(["The guide", "b.org/w_(y)"])
})

test("a reply that didn't use the web has no list", () => {
  expect(listSources([text("[Docs](https://a.com)")])).toEqual([])
})

test("reads links to files, with their line", () => {
  expect(parseFileLink("/w/my%20app/index.html")).toEqual({
    path: "/w/my app/index.html",
    line: undefined,
  })
  expect(parseFileLink("src/a.ts:12:3")).toEqual({ path: "src/a.ts", line: 12 })
  expect(parseFileLink("a.ts:7")).toEqual({ path: "a.ts", line: 7 })
  expect(parseFileLink("file:///w/a.ts#L5-L9")).toEqual({
    path: "/w/a.ts",
    line: 5,
  })
  expect(parseFileLink("C:/w/a.ts:3")).toEqual({ path: "C:/w/a.ts", line: 3 })
  for (const other of ["https://a.com/x", "mailto:a@b.c", "#top", "//a.com"]) {
    expect(parseFileLink(other)).toBeUndefined()
  }
})

test("tells code that could name a file from other code", () => {
  expect(parseFileMention("DESIGN.md")).toEqual({ path: "DESIGN.md" })
  expect(parseFileMention("src/$id.tsx:12")).toEqual({
    path: "src/$id.tsx",
    line: 12,
  })
  for (const file of [".gitignore", "Dockerfile", "bin/run"]) {
    expect(parseFileMention(file)?.path).toBe(file)
  }
  for (const other of [
    "main",
    "bun run a.ts",
    "src/*.ts",
    "src/",
    "...",
    "https://a.com/x.ts",
  ]) {
    expect(parseFileMention(other)).toBeUndefined()
  }
})
