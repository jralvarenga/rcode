import { expect, test } from "bun:test"

import { checkSteps, fillIn, usesInput } from "@/lib/workflows/definition"
import type { StepState, WorkflowStep } from "@/models/workflow"

const ask = (id: string, message?: string): WorkflowStep => ({
  id,
  title: id,
  kind: "approval",
  message,
})
const script: WorkflowStep = {
  id: "build",
  title: "Build",
  kind: "script",
  projectId: "p",
  scriptId: "s",
  retries: 0,
}
const done = (output: string): StepState => ({
  status: "completed",
  attempts: 1,
  output,
})

test("fills in the input and what earlier steps ended with", () => {
  const run = {
    steps: [ask("a"), ask("b")],
    states: [done("one"), done("two")],
    input: "PR 4",
  }
  expect(fillIn("{{input}}: {{steps.a}} {{ steps.b }}", run)).toBe(
    "PR 4: one two"
  )
})

test("doesn't fill in what an answer brings", () => {
  const run = {
    steps: [ask("a"), ask("b")],
    states: [done("{{steps.b}} $& {{input}}"), done("secret")],
    input: "x",
  }
  expect(fillIn("{{steps.a}}", run)).toBe("{{steps.b}} $& {{input}}")
})

test("says whether a workflow needs an input", () => {
  expect(usesInput({ steps: [ask("a", "Look at {{ input }}")] })).toBe(true)
  expect(usesInput({ steps: [ask("a", "Look")] })).toBe(false)
})

test("refuses steps that could never work", () => {
  expect(() => checkSteps([ask("a"), ask("a")], "checkout")).toThrow(
    "Two steps"
  )
  expect(() =>
    checkSteps([ask("a", "{{steps.b}}"), ask("b")], "checkout")
  ).toThrow("no step before it")
  expect(() => checkSteps([ask("a", "{{steps.a}}")], "checkout")).toThrow(
    "no step before it"
  )
  expect(() => checkSteps([script], "worktree")).toThrow("needs an agent")
  expect(() => checkSteps([script], "checkout")).not.toThrow()
})
