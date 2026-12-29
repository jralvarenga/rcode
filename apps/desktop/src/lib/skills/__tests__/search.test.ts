import { describe, expect, test } from "bun:test"

import { isFree, listSources, matchesSkill } from "@/lib/skills/search"

describe("matchesSkill", () => {
  const skill = { name: "code-review", description: "Reviews a Pull request" }

  test("finds words of the name and the description in any order", () => {
    expect(matchesSkill(skill, " pull  CODE ")).toBe(true)
  })

  test("needs every word", () => {
    expect(matchesSkill(skill, "code design")).toBe(false)
  })

  test("matches everything without a search", () => {
    expect(matchesSkill(skill, "")).toBe(true)
  })
})

test("lists each repository once, the most used first", () => {
  const skills = ["a", "b", "b"].map((source) => ({ source }))
  expect(listSources(skills)).toEqual([
    { source: "b", count: 2 },
    { source: "a", count: 1 },
  ])
})

test("a skill is only free when no other has its name", () => {
  const free = { isAdded: false, addedFrom: null, isTaken: false }
  expect(isFree(free)).toBe(true)
  expect(isFree({ ...free, isAdded: true })).toBe(false)
  expect(isFree({ ...free, addedFrom: "https://github.com/a/b" })).toBe(false)
  expect(isFree({ ...free, isTaken: true })).toBe(false)
})
