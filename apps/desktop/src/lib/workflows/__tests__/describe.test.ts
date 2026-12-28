import { expect, test } from "bun:test"

import { splitPlaces } from "@/lib/workflows/definition"
import {
  describeRun,
  firstLine,
  groupRuns,
  readRunTitle,
  workflowTabTitle,
} from "@/lib/workflows/describe"
import type { Workflow, WorkflowRun } from "@/models/workflow"

const workflow = (id: string, title = id): Workflow => ({
  id,
  title,
  steps: [{ id: "ok", title: "Go on?", kind: "approval" }],
  triggers: [],
  workspace: "checkout",
  isEnabled: true,
  createdAt: 0,
})

const run = (id: string, change: Partial<WorkflowRun> = {}): WorkflowRun => ({
  id,
  workflowId: "a",
  key: id,
  title: id,
  origin: "person",
  steps: workflow("a").steps,
  states: [{ status: "waiting", attempts: 1 }],
  workspace: "checkout",
  status: "running",
  startedAt: 1,
  updatedAt: 1,
  ...change,
})

test("puts the runs that need the person apart from the rest", () => {
  const groups = groupRuns([
    run("old", { status: "completed", endedAt: 2 }),
    run("queued", { status: "queued", startedAt: 9 }),
    run("waits"),
    run("new", { status: "cancelled", endedAt: 5 }),
    run("paused", { status: "paused", startedAt: 3 }),
  ])
  const ids = (some: WorkflowRun[]) => some.map(({ id }) => id)
  expect(ids(groups.waiting)).toEqual(["paused", "waits"])
  expect(ids(groups.active)).toEqual(["queued"])
  expect(ids(groups.ended)).toEqual(["new", "old"])
})

test("names a tab after its workflow, or what its run is about", () => {
  const workflows = [workflow("a", "Review")]
  const runs = [run("r", { title: "Review: #4 Fix" })]
  const title = (tab: Parameters<typeof workflowTabTitle>[0]) =>
    workflowTabTitle(tab, workflows, runs)
  expect(title({ kind: "workflow", workflowId: "a" })).toBe("Review")
  expect(title({ kind: "run", runId: "r" })).toBe("#4 Fix")
  // Before they are read.
  expect(title({ kind: "workflow", workflowId: "x" })).toBe("Workflow")
  expect(title({ kind: "run", runId: "x" })).toBe("Run")
})

test("tells what a run is about from its workflow's name", () => {
  const review = workflow("a", "Review")
  expect(readRunTitle(run("r", { title: "Review: #4 Fix" }), review)).toEqual({
    title: "#4 Fix",
    workflow: "Review",
  })
  // A plain run, and one from before its workflow was renamed.
  for (const title of ["Review", "Old name: #4 Fix"]) {
    expect(readRunTitle(run("r", { title }), review)).toEqual({ title })
  }
})

test("says how a run stands", () => {
  expect(describeRun(run("r"))).toBe("Needs your approval")
  expect(describeRun(run("r", { status: "paused" }))).toBe("Paused")
  expect(describeRun(run("r", { status: "stopped" }))).toBe("Rejected")
  const waits = { status: "waiting" as const, attempts: 1, wakeAt: 60_000 }
  expect(
    describeRun(
      run("r", {
        steps: [{ id: "w", title: "w", kind: "wait", minutes: 1 }],
        states: [waits],
      })
    )
  ).toStartWith("Waits until")
})

test("previews a result with its first line in plain words", () => {
  expect(firstLine("\n1. **`a.ts`**: off by one\n2. more")).toBe(
    "a.ts: off by one"
  )
  expect(firstLine("## Done\nAll of it")).toBe("Done")
  expect(firstLine("  \n")).toBe("")
})

test("splits a step's text without losing any of it", () => {
  const text = "Review {{input}}, then {{ steps.fix-it }} {{other}}"
  const pieces = splitPlaces(text)
  expect(pieces.map(({ text }) => text).join("")).toBe(text)
  expect(pieces.filter(({ kind }) => kind !== "text")).toEqual([
    { kind: "input", text: "{{input}}" },
    { kind: "step", text: "{{ steps.fix-it }}", stepId: "fix-it" },
  ])
})
