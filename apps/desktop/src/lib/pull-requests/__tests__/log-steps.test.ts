import { expect, test } from "bun:test"

import { readLogSteps } from "../log-steps"

test("splits a log into its steps and marks the one that failed", () => {
  const steps = readLogSteps(
    [
      "Runner version 2",
      "##[group]Run actions/checkout@v4",
      "with:",
      "##[endgroup]",
      "##[group]Getting Git version info",
      "##[endgroup]",
      "##[group]Run bun test",
      "bun test",
      "##[endgroup]",
      "",
      "(pass) adds",
      "(fail) subtracts",
      "##[error]Process completed with exit code 1.",
      "Post job cleanup.",
    ].join("\n")
  )
  expect(steps.map(({ title, hasFailed }) => [title, hasFailed])).toEqual([
    [undefined, false],
    ["actions/checkout@v4", false],
    ["bun test", true],
    ["Clean up", false],
  ])
  expect(steps[1]?.lines.at(-1)).toEqual({
    text: "Getting Git version info",
    tone: "heading",
  })
  expect(steps[2]?.lines.map(({ tone }) => tone)).toEqual([
    undefined,
    undefined,
    "quiet",
    "error",
    "error",
  ])
  expect(steps[2]?.lines.at(-1)?.text).toBe(
    "Process completed with exit code 1."
  )
})

test("a log without steps is one piece", () => {
  expect(readLogSteps("\nplain\n\n")).toEqual([
    { lines: [{ text: "plain" }], hasFailed: false },
  ])
  expect(readLogSteps("")).toEqual([])
})

test("only GitHub's marker fails a step, not what a test prints", () => {
  const [step] = readLogSteps("##[group]Run x\nerror: expected by a test")
  expect(step?.hasFailed).toBe(false)
  expect(step?.lines[0]?.tone).toBe("error")
})
