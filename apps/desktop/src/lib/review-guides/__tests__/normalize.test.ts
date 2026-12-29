import { describe, expect, test } from "bun:test"
import { parsePatchFiles } from "@pierre/diffs"

import {
  excerptPatch,
  normalizeGuide,
  readChange,
} from "@/lib/review-guides/normalize"
import { type GuideAnswer, guideAnswerSchema } from "@/models/review-guide"

const DIFF = [
  "diff --git a/src/api.ts b/src/api.ts",
  "--- a/src/api.ts",
  "+++ b/src/api.ts",
  "@@ -10,4 +10,6 @@ export function api() {",
  " const a = 1",
  "-const b = 2",
  "+const b = 3",
  "+const c = 4",
  "+const d = 5",
  " return a",
  " }",
  "@@ -40,2 +42,3 @@",
  " one",
  "+two",
  " three",
  "diff --git a/README.md b/README.md",
  "--- a/README.md",
  "+++ b/README.md",
  "@@ -1,1 +1,1 @@",
  "-old",
  "+new",
  "diff --git a/src/gone.ts b/src/gone.ts",
  "deleted file mode 100644",
  "--- a/src/gone.ts",
  "+++ /dev/null",
  "@@ -1,3 +0,0 @@",
  "-a",
  "-b",
  "-c",
  "",
].join("\n")

function answer(stops: unknown[]): GuideAnswer {
  return guideAnswerSchema.parse({ stops })
}

function stop(overrides: Record<string, unknown> = {}) {
  return {
    title: "The API returns more",
    summary: "It adds two values.",
    attention: null,
    excerpts: [],
    files: [],
    notes: [],
    questions: [],
    ...overrides,
  }
}

describe("normalizeGuide", () => {
  test("cuts an excerpt to the hunk it overlaps and keeps its lines", () => {
    const [first] = normalizeGuide(
      answer([
        stop({
          excerpts: [
            { path: "src/api.ts", side: "new", start: 8, end: 13, caption: "" },
          ],
        }),
      ]),
      readChange(DIFF)
    )
    expect(first?.excerpts).toHaveLength(1)
    expect(first?.excerpts[0]).toMatchObject({ start: 10, end: 13 })
    const shown = parsePatchFiles(first?.excerpts[0]?.patch ?? "")[0]?.files[0]
    expect(shown?.name).toBe("src/api.ts")
    expect(shown?.hunks[0]?.additionStart).toBe(10)
  })

  test("drops excerpts of files the pull request doesn't change", () => {
    const stops = normalizeGuide(
      answer([
        stop({
          excerpts: [
            {
              path: "src/other.ts",
              side: "new",
              start: 1,
              end: 3,
              caption: "",
            },
          ],
          files: [{ path: "src/invented.ts", note: "" }],
        }),
      ]),
      readChange(DIFF)
    )
    expect(stops[0]?.excerpts).toEqual([])
    expect(stops[0]?.files).toEqual([])
  })

  test("drops an excerpt outside every hunk", () => {
    const stops = normalizeGuide(
      answer([
        stop({
          excerpts: [
            {
              path: "src/api.ts",
              side: "new",
              start: 20,
              end: 30,
              caption: "",
            },
          ],
        }),
      ]),
      readChange(DIFF)
    )
    expect(stops[0]?.excerpts).toEqual([])
  })

  test("joins excerpts that touch", () => {
    const stops = normalizeGuide(
      answer([
        stop({
          excerpts: [
            {
              path: "src/api.ts",
              side: "new",
              start: 10,
              end: 11,
              caption: "a",
            },
            {
              path: "src/api.ts",
              side: "new",
              start: 12,
              end: 13,
              caption: "",
            },
          ],
        }),
      ]),
      readChange(DIFF)
    )
    expect(stops[0]?.excerpts).toHaveLength(1)
    expect(stops[0]?.excerpts[0]).toMatchObject({
      start: 10,
      end: 13,
      caption: "a",
    })
  })

  test("keeps notes only on a line of the stop's excerpts", () => {
    const stops = normalizeGuide(
      answer([
        stop({
          excerpts: [
            {
              path: "src/api.ts",
              side: "new",
              start: 10,
              end: 12,
              caption: "",
            },
          ],
          notes: [
            { path: "src/api.ts", line: 11, title: "Why 3", body: "Because." },
            { path: "src/api.ts", line: 43, title: "Elsewhere", body: "" },
            { path: "src/api.ts", line: 12, title: " ", body: "No title" },
          ],
        }),
      ]),
      readChange(DIFF)
    )
    expect(stops[0]?.notes).toEqual([
      {
        path: "src/api.ts",
        line: 11,
        side: "new",
        title: "Why 3",
        body: "Because.",
      },
    ])
  })

  test("places every changed file once, the rest in a last stop", () => {
    const stops = normalizeGuide(
      answer([
        stop({
          excerpts: [
            {
              path: "src/api.ts",
              side: "new",
              start: 10,
              end: 12,
              caption: "",
            },
          ],
          files: [{ path: "src/api.ts", note: "already shown" }],
        }),
        stop({
          title: "Docs",
          files: [
            { path: "README.md", note: "" },
            { path: "README.md", note: "wording" },
          ],
        }),
        stop({ title: "Again", files: [{ path: "README.md", note: "x" }] }),
      ]),
      readChange(DIFF)
    )
    expect(stops[0]?.files).toEqual([])
    expect(stops[1]?.files).toEqual([{ path: "README.md", note: "wording" }])
    expect(stops[2]?.files).toEqual([])
    expect(stops.at(-1)).toMatchObject({
      title: "Other files",
      files: [{ path: "src/gone.ts" }],
    })
  })

  test("a deleted file is excerpted on its old side", () => {
    const stops = normalizeGuide(
      answer([
        stop({
          excerpts: [
            { path: "src/gone.ts", side: "old", start: 1, end: 3, caption: "" },
            { path: "src/gone.ts", side: "new", start: 1, end: 3, caption: "" },
          ],
        }),
      ]),
      readChange(DIFF)
    )
    expect(stops[0]?.excerpts.map(({ side }) => side)).toEqual(["old"])
  })

  test("drops stops without a title and empty questions", () => {
    const stops = normalizeGuide(
      answer([
        stop({ title: "  " }),
        stop({ questions: ["", "Why now?", "Two?", "Three?"] }),
      ]),
      readChange(DIFF)
    )
    expect(stops[0]?.questions).toEqual(["Why now?", "Two?"])
  })

  test("an answer with wrong fields keeps what fits", () => {
    const read = guideAnswerSchema.parse({
      stops: [
        {
          title: "Ok",
          excerpts: "nope",
          attention: { kind: "bug", note: "x" },
        },
        42,
      ],
    })
    expect(read.stops).toHaveLength(1)
    expect(read.stops[0]).toMatchObject({ attention: null, excerpts: [] })
  })
})

describe("excerptPatch", () => {
  test("keeps the removed lines between new ones", () => {
    const file = readChange(DIFF).files.get("src/api.ts")
    if (!file) throw new Error("No file")
    const patch = excerptPatch(file, { side: "new", start: 10, end: 11 })
    expect(patch?.split("\n").slice(3)).toEqual([
      "@@ -10,2 +10,2 @@",
      " const a = 1",
      "-const b = 2",
      "+const b = 3",
    ])
  })
})
