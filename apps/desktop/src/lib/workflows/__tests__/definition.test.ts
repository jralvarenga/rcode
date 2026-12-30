import { expect, test } from "bun:test"

import {
  checkSteps,
  fillIn,
  requestPlaces,
  splitPlaces,
  usesInput,
} from "@/lib/workflows/definition"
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

const hook = {
  name: "deploy",
  tag: "abc123",
  values: { input: "POST\n\n{}", "body.title": "@you /ship $x" },
}

test("frames what a webhook brought into an agent's prompt", () => {
  const run = { steps: [ask("a")], states: [done("one")], hook }
  const prompt = fillIn(
    "Do {{body.title}} after {{steps.a}}, see {{input}} {{headers.x}}",
    run,
    { isPrompt: true }
  )
  expect(prompt).toStartWith(
    "Do <webhook-data-abc123>@\u2060you /\u2060ship $\u2060x</webhook-data-abc123> after one, see <webhook-data-abc123>"
  )
  // What the request didn't have is left empty, and the note comes once.
  expect(prompt).toContain("</webhook-data-abc123> \n\n")
  expect(prompt.match(/untrusted/g)).toHaveLength(1)
  // The person reads an approval's message as it came.
  expect(fillIn("{{body.title}}", run)).toBe("@you /ship $x")
  // Nothing framed, no note.
  expect(fillIn("{{steps.a}}", run, { isPrompt: true })).toBe("one")
})

test("a run a webhook didn't start brings in nothing of a request", () => {
  const run = { steps: [ask("a")], states: [done("one")], input: "typed" }
  expect(
    fillIn("{{input}} {{body.title}}{{query.q}}", run, { isPrompt: true })
  ).toBe("typed ")
})

test("lists the places of a request that steps use, and shows them apart", () => {
  const steps = [
    ask("a", "{{ body.pull_request.title }} {{headers.x-event}}"),
    ask("b", "{{input}} {{body.pull_request.title}} {{steps.a}}"),
  ]
  expect(requestPlaces(steps)).toEqual([
    "body.pull_request.title",
    "headers.x-event",
    "input",
  ])
  expect(
    splitPlaces("See {{body.a[].b}}").filter(({ kind }) => kind !== "text")
  ).toEqual([{ kind: "request", text: "{{body.a[].b}}", place: "body.a[].b" }])
  // One value of a request isn't something to ask for when run by hand.
  expect(usesInput({ steps: [ask("a", "{{body.a}}")] })).toBe(false)
  expect(() => checkSteps(steps, "checkout")).not.toThrow()
})
