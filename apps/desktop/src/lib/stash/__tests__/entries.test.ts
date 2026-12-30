import { describe, expect, test } from "bun:test"

import { modeMentions, toToken } from "@/lib/chat/mentions"
import {
  filesOver,
  matchesStash,
  mergeStash,
  readStash,
  stashLines,
  stashOwner,
  stashSnippet,
  stashText,
  writeStash,
} from "@/lib/stash/entries"
import type { ChatAttachment, Mention } from "@/models/chat"
import type { LineComment } from "@/models/line-comment"
import type { StashEntry } from "@/models/stash"

const skill: Mention = { kind: "skill", id: "review", name: "review" }

function file(name: string, chatId = "stash-1"): ChatAttachment {
  return {
    id: `id-${name}`,
    chatId,
    name,
    size: 10,
    type: "text/plain",
    kind: "text",
    saved: name,
  }
}

function comment(id: string): LineComment {
  return {
    id,
    place: "changes",
    path: "src/app.ts",
    label: "app.ts:3",
    text: "Why?",
    quote: "const a = 1",
    language: "ts",
    index: 0,
  } as LineComment
}

function entry(change: Partial<StashEntry> = {}): StashEntry {
  return {
    id: "1",
    createdAt: 1,
    text: "Fix the login form",
    attachments: [],
    ...change,
  }
}

describe("readStash", () => {
  test("reads what writeStash wrote, without files or previews", () => {
    const withFile = entry({
      attachments: [
        {
          ...file("notes.txt"),
          file: new File(["x"], "notes.txt"),
          url: "blob:x",
        },
      ],
      mentions: [skill],
      lineComments: [comment("c1")],
    })
    const read = readStash(writeStash([withFile]))
    expect(read).toHaveLength(1)
    expect(read[0]?.attachments[0]).toEqual(file("notes.txt"))
    expect(read[0]?.mentions).toEqual([skill])
    expect(read[0]?.lineComments?.[0]?.id).toBe("c1")
  })

  test("keeps a captured window's details", () => {
    const capture = { app: "Safari", title: "Docs", text: "Sign in" }
    const picture = { ...file("shot.png"), kind: "image" as const, capture }
    const read = readStash(writeStash([entry({ attachments: [picture] })]))
    expect(read[0]?.attachments[0]?.capture).toEqual(capture)
  })

  test("leaves out one entry it can't read, never the rest", () => {
    const raw = JSON.stringify({ entries: [{ id: 3 }, entry()] })
    expect(readStash(raw).map(({ id }) => id)).toEqual(["1"])
  })

  test("is empty when nothing or something broken was kept", () => {
    expect(readStash(null)).toEqual([])
    expect(readStash("{")).toEqual([])
    expect(readStash('{"entries":4}')).toEqual([])
  })
})

describe("stashOwner", () => {
  test("is a chat id Rust accepts, apart from every chat", () => {
    expect(stashOwner("0b6c-41")).toMatch(/^stash-[0-9a-z-]+$/)
  })
})

describe("stashText and stashLines", () => {
  const text = `${toToken(modeMentions.plan)} the move\n\n\n\nthen ${toToken(skill)}   it`
  const mentions = [modeMentions.plan, skill]

  test("write references as they read when sent", () => {
    expect(stashText({ text, mentions })).toBe("Plan the move then $review it")
  })

  test("keep the lines for the preview", () => {
    expect(stashLines({ text, mentions })).toBe(
      "Plan the move\n\nthen $review it"
    )
  })
})

describe("stashSnippet", () => {
  test("cuts a long prompt", () => {
    const snippet = stashSnippet(entry({ text: "word ".repeat(40) }))
    expect(snippet.length).toBeLessThanOrEqual(91)
    expect(snippet.endsWith("…")).toBe(true)
  })

  test("names what an entry without text holds", () => {
    expect(stashSnippet(entry({ text: "", attachments: [file("a")] }))).toBe(
      "1 file"
    )
    expect(
      stashSnippet(
        entry({ text: " ", lineComments: [comment("1"), comment("2")] })
      )
    ).toBe("2 line comments")
    expect(
      stashSnippet(
        entry({
          text: "",
          attachments: [file("a")],
          lineComments: [comment("1")],
        })
      )
    ).toBe("2 attachments")
  })
})

describe("matchesStash", () => {
  test("needs every word, in any order and case", () => {
    const found = entry({ attachments: [file("trace.log")] })
    expect(matchesStash(found, "")).toBe(true)
    expect(matchesStash(found, "LOGIN fix")).toBe(true)
    expect(matchesStash(found, "trace")).toBe(true)
    expect(matchesStash(found, "login signup")).toBe(false)
  })
})

describe("filesOver", () => {
  test("counts the files past ten in one message", () => {
    const four = Array.from({ length: 4 }, (_, index) => file(`${index}`))
    const eight = Array.from({ length: 8 }, (_, index) => file(`d${index}`))
    const draft = { text: "", attachments: eight, updatedAt: 1 }
    expect(filesOver(draft, entry({ attachments: four }))).toBe(2)
    expect(filesOver(undefined, entry({ attachments: four }))).toBe(0)
  })
})

describe("mergeStash", () => {
  test("fills an empty composer", () => {
    const merged = mergeStash(
      { text: "  ", mentions: undefined },
      entry({ mentions: [skill], lineComments: [comment("1")] })
    )
    expect(merged.text).toBe("Fix the login form")
    expect(merged.mentions).toEqual([skill])
    expect(merged.lineComments?.map(({ id }) => id)).toEqual(["1"])
  })

  test("never loses what was written, which stays first", () => {
    const merged = mergeStash(
      { text: "Also check signup\n", lineComments: [comment("1")] },
      entry({ lineComments: [comment("1"), comment("2")] })
    )
    expect(merged.text).toBe("Also check signup\n\nFix the login form")
    expect(merged.lineComments?.map(({ id }) => id)).toEqual(["1", "2"])
  })

  test("keeps the composer's mode when both have one", () => {
    const merged = mergeStash(
      {
        text: `${toToken(modeMentions.ask)} why`,
        mentions: [modeMentions.ask],
      },
      entry({
        text: `${toToken(modeMentions.plan)} the move`,
        mentions: [modeMentions.plan],
      })
    )
    expect(merged.text).toBe(`${toToken(modeMentions.ask)} why\n\nthe move`)
  })

  test("takes the entry's mode into a composer without one", () => {
    const merged = mergeStash(
      { text: "first" },
      entry({
        text: `${toToken(modeMentions.plan)} the move`,
        mentions: [modeMentions.plan],
      })
    )
    expect(merged.text).toBe(`first\n\n${toToken(modeMentions.plan)} the move`)
    expect(merged.mentions).toEqual([modeMentions.plan])
  })
})
