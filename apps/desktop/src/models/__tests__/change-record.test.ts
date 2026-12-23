import { expect, test } from "bun:test"

import { parseChangeRecord, redactSecrets } from "@/models/change-record"
import { turnSchema } from "@/models/history"

const record = {
  kind: "fix" as const,
  title: "Keep composer drafts",
  area: "Chat",
  summary:
    "The composer saves drafts before navigation. That preserves unsent work.",
}

test("accepts strict summary JSON and skip markers", () => {
  expect(parseChangeRecord(JSON.stringify(record))).toEqual(record)
  expect(parseChangeRecord('{"skip":true}')).toEqual({ skip: true })
})

test("rejects invalid or secret-like summary output", () => {
  expect(() => parseChangeRecord("Here is the JSON: {}")).toThrow()
  expect(() =>
    parseChangeRecord(JSON.stringify({ ...record, area: "store.ts" }))
  ).toThrow()
  expect(() =>
    parseChangeRecord(JSON.stringify({ ...record, title: "a ".repeat(41) }))
  ).toThrow()
  expect(() =>
    parseChangeRecord(JSON.stringify({ ...record, extra: true }))
  ).toThrow()
  expect(
    parseChangeRecord(JSON.stringify({ ...record, summary: "token=private" }))
  ).toEqual({ skip: true })
})

test("retains a validated record when reading a saved turn", () => {
  const turn = turnSchema.parse(
    JSON.parse(
      JSON.stringify({
        id: "turn",
        startedAt: 1,
        status: "completed",
        model: {
          id: "model",
          agent: "openai",
          cliId: "model",
          name: "Model",
          note: null,
          isDefault: true,
          efforts: [],
          defaultEffort: null,
        },
        parts: [],
        record,
      })
    )
  )
  expect(turn.record).toEqual(record)
})

test("reads a fenced answer and plain prose that only looks like a path", () => {
  expect(
    parseChangeRecord(`\`\`\`json\n${JSON.stringify(record)}\n\`\`\``)
  ).toEqual(record)
  const prose = {
    ...record,
    summary:
      "Builds now run on Node.js 24 and/or Bun. This keeps CI and local builds the same.",
  }
  expect(parseChangeRecord(JSON.stringify(prose))).toEqual(prose)
  // Titles become graph labels, so they never name a file.
  expect(() =>
    parseChangeRecord(JSON.stringify({ ...record, title: "Fix chat-page.tsx" }))
  ).toThrow()
})

test("accepts versions and slash-separated prose in descriptions", () => {
  const prose = {
    ...record,
    title: "Bump Vite to 8.0",
    area: "Build and/or release",
    summary: "Bump Vite to 8.0, e.g. for read/write tools and/or previews.",
  }
  expect(parseChangeRecord(JSON.stringify(prose))).toEqual(prose)
  const filenameInSummary = { ...prose, summary: "Edit build.ts." }
  expect(parseChangeRecord(JSON.stringify(filenameInSummary))).toEqual(
    filenameInSummary
  )
  expect(() =>
    parseChangeRecord(JSON.stringify({ ...prose, area: "src/lib/build" }))
  ).toThrow()
})

test("redacts secret-like spans and keeps the rest", () => {
  const text = redactSecrets(
    "Edited apps/desktop/src/components/context/knowledge-graph.tsx with token=abc"
  )
  expect(text).toContain("Edited")
  expect(text).toContain("[redacted]")
  expect(text).not.toContain("token=")
})
