import { expect, test } from "bun:test"

import { oldRuns } from "@/lib/workflows/store"
import type { WorkflowRun } from "@/models/workflow"

const DAY = 24 * 60 * 60_000
const NOW = 100 * DAY

function ended(
  id: string,
  origin: WorkflowRun["origin"],
  endedAt: number
): WorkflowRun {
  return {
    id,
    workflowId: "w",
    key: id,
    title: id,
    origin,
    steps: [{ id: "a", title: "a", kind: "approval" }],
    states: [{ status: "completed", attempts: 1 }],
    workspace: "checkout",
    status: "completed",
    startedAt: endedAt,
    updatedAt: endedAt,
    endedAt,
  }
}

test("keeps 30 ended runs, and a webhook's from the last day besides", () => {
  const runs = [
    ...Array.from({ length: 40 }, (_, index) =>
      ended(`person-${index}`, "person", NOW - index * 1000)
    ),
    ended("recent-hook", "webhook", NOW - DAY + 60_000),
    ended("old-hook", "webhook", NOW - DAY - 60_000),
    ended("elsewhere", "person", 0),
  ]
  runs[runs.length - 1] = {
    ...runs[runs.length - 1],
    workflowId: "other",
  } as WorkflowRun
  const old = oldRuns(runs, "w", NOW).map(({ id }) => id)
  expect(old).toContain("old-hook")
  expect(old).not.toContain("recent-hook")
  expect(old).not.toContain("elsewhere")
  expect(old.filter((id) => id.startsWith("person-"))).toHaveLength(10)
})

test("only so many of a busy webhook's runs are kept", () => {
  const runs = Array.from({ length: 600 }, (_, index) =>
    ended(`hook-${index}`, "webhook", NOW - index * 1000)
  )
  expect(oldRuns(runs, "w", NOW)).toHaveLength(600 - 30 - 500)
})
