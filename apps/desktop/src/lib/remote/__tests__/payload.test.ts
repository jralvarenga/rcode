import { expect, test } from "bun:test"

import { parsePayload } from "@/lib/remote/payload"
import {
  reviewInputSchema,
  stackedActionInputSchema,
} from "@/models/remote-git"

test("a null an app wrote for a field left out counts as left out", () => {
  const input = {
    actionId: "a",
    cwd: "/work/app",
    action: "commit",
    commitMessage: null,
    filePaths: null,
  }
  expect(parsePayload(stackedActionInputSchema, input).data).toEqual({
    actionId: "a",
    cwd: "/work/app",
    action: "commit",
  })
  // What the app sent stays as it was.
  expect(input.commitMessage).toBeNull()
})

test("a null that means something stays", () => {
  const input = {
    cwd: "/work/app",
    baseRef: null,
    file: { path: "a.ts", previousPath: null, sourceKind: "working-tree" },
  }
  const parsed = parsePayload(reviewInputSchema, input)
  expect(parsed.data?.file).toEqual({
    path: "a.ts",
    previousPath: null,
    sourceKind: "working-tree",
  })
  expect(parsed.data).not.toHaveProperty("baseRef")
})

test("a missing field, or a null in a list, is still refused", () => {
  const input = { actionId: "a", cwd: "/work/app", action: "commit" }
  const refused = [
    { ...input, cwd: null },
    { ...input, filePaths: [null] },
    null,
  ]
  for (const payload of refused) {
    expect(parsePayload(stackedActionInputSchema, payload).success).toBe(false)
  }
})

test("a git action in a deep folder can be read", () => {
  const cwd = `/${"folder/".repeat(100)}app`
  const target = JSON.stringify(["rcode-1", cwd])
  const actionId = `${target.length}:${target}a-1`
  const input = { actionId, cwd, action: "commit" }
  expect(parsePayload(stackedActionInputSchema, input).success).toBe(true)
})
