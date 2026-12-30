import { expect, test } from "bun:test"

import {
  hasActionablePlan,
  planStatuses,
  remotePlanId,
} from "@/lib/remote/plans"
import type { ChatTurn, PromptMode } from "@/models/chat"

function turn(
  id: string,
  mode: PromptMode | undefined,
  plans: string[] = [],
  status: ChatTurn["status"] = "completed"
): ChatTurn {
  return {
    id,
    status,
    startedAt: 1,
    endedAt: status === "running" ? undefined : 2,
    prompt: { id, text: id, attachments: [], access: "ask", mode },
    parts: plans.map((partId) => ({
      type: "planDocument",
      id: partId,
      text: "# Plan",
      startedAt: 1,
      endedAt: status === "running" ? undefined : 2,
    })),
  } as unknown as ChatTurn
}

test("the last plan waits to be done, and earlier ones were replaced", () => {
  const turns = [turn("t1", "plan", ["a"]), turn("t2", "plan", ["b"])]
  expect(planStatuses(turns)).toEqual(
    new Map([
      [remotePlanId("t1", "a"), "superseded"],
      [remotePlanId("t2", "b"), "active"],
    ])
  )
  expect(hasActionablePlan(turns)).toBe(true)
})

test("a message that isn't a plan does the plans before it", () => {
  const turns = [
    turn("t1", "plan", ["a"]),
    turn("t2", undefined),
    turn("t3", "plan", ["b"]),
  ]
  const statuses = planStatuses(turns)
  expect(statuses.get(remotePlanId("t1", "a"))).toBe("completed")
  expect(statuses.get(remotePlanId("t3", "b"))).toBe("active")
  expect(hasActionablePlan(turns.slice(0, 2))).toBe(false)
})

test("a watch or another agent that wakes the chat leaves the plan waiting", () => {
  const woken = turn("t2", undefined)
  const told = turn("t3", undefined)
  Object.assign(woken.prompt ?? {}, { watch: { kind: "timer" } })
  Object.assign(told.prompt ?? {}, { sentBy: { chatId: "c2" } })
  const turns = [turn("t1", "plan", ["a"]), woken, told]
  expect(hasActionablePlan(turns)).toBe(true)
})

test("a plan being written is a draft, and asking again keeps the last", () => {
  const writing = [turn("t1", "plan", ["a"], "running")]
  expect(planStatuses(writing).get(remotePlanId("t1", "a"))).toBe("draft")
  expect(hasActionablePlan(writing)).toBe(false)
  // A plan-mode question that hasn't answered yet leaves the plan waiting.
  const asking = [turn("t1", "plan", ["a"]), turn("t2", "plan", [], "running")]
  expect(planStatuses(asking).get(remotePlanId("t1", "a"))).toBe("active")
})

test("a chat without plans has none waiting", () => {
  expect(planStatuses([turn("t1", undefined)]).size).toBe(0)
  expect(hasActionablePlan([])).toBe(false)
})
