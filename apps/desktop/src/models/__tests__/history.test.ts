import { expect, test } from "bun:test"

import { turnSchema } from "@/models/history"

const model = {
  id: "opus",
  agent: "claude",
  cliId: "opus",
  name: "Opus",
  note: null,
  isDefault: true,
  efforts: [],
  defaultEffort: null,
}

const turn = {
  id: "t",
  startedAt: 1,
  endedAt: 2,
  model,
  parts: [{ id: "a", type: "text", text: "Done", startedAt: 1 }],
  status: "completed",
}

test("a turn keeps how many of its steps were deleted", () => {
  expect(turnSchema.parse({ ...turn, deletedSteps: 12 }).deletedSteps).toBe(12)
})

test("a turn without deleted steps, or with a count it can't read, has none", () => {
  expect(turnSchema.parse(turn).deletedSteps).toBeUndefined()
  expect(
    turnSchema.parse({ ...turn, deletedSteps: "many" }).deletedSteps
  ).toBeUndefined()
})
