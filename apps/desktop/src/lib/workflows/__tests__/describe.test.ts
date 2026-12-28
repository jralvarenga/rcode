import { expect, test } from "bun:test"

import { splitPlaces } from "@/lib/workflows/definition"
import {
  describeRun,
  firstLine,
  pickShown,
  readRunTitle,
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

test("shows what was chosen, else what needs the person first", () => {
  const all = {
    workflows: [workflow("a"), workflow("b")],
    runs: [run("queued", { status: "queued", startedAt: 9 }), run("waits")],
  }
  expect(pickShown(all, {})).toMatchObject({
    run: { id: "waits" },
    isChosen: false,
  })
  expect(pickShown(all, { workflow: "b" })).toMatchObject({
    workflow: { id: "b" },
    isChosen: true,
  })
  // One that was deleted falls back to the same as nothing chosen.
  expect(pickShown(all, { run: "gone" })).toMatchObject({
    run: { id: "waits" },
    isChosen: false,
  })
  const over = [run("over", { status: "completed" })]
  expect(pickShown({ ...all, runs: over }, {})).toMatchObject({
    workflow: { id: "a" },
  })
  expect(pickShown({ workflows: [], runs: [] }, {})).toBeUndefined()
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
