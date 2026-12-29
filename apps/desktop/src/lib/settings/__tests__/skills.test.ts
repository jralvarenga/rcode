import { expect, test } from "bun:test"

import { mergeSkills } from "@/lib/settings/skills"
import type { SyncedSkill } from "@/models/skills"

function skill(version = "a"): SyncedSkill {
  return {
    description: "Does it",
    source: "https://github.com/octocat/skills.git",
    commit: version.repeat(40),
  }
}

test("a skill added here goes to the repository", () => {
  const merged = mergeSkills({ design: skill() }, {}, {})
  expect(merged.file).toEqual({ design: skill() })
  expect(merged.wanted).toEqual({})
  expect(merged.removed).toEqual([])
})

test("one added elsewhere comes here", () => {
  const merged = mergeSkills({}, {}, { design: skill() })
  expect(merged.wanted).toEqual({ design: skill() })
  expect(merged.file).toEqual({ design: skill() })
})

test("one removed here leaves the repository", () => {
  const known = { design: skill(), testing: skill() }
  const merged = mergeSkills({ testing: skill() }, known, known)
  expect(merged.file).toEqual({ testing: skill() })
  expect(merged.wanted).toEqual({})
})

test("one removed elsewhere is removed here", () => {
  const known = { design: skill() }
  const merged = mergeSkills(known, known, {})
  expect(merged.removed).toEqual(["design"])
  expect(merged.next).toEqual({})
})

test("computers that change different skills keep both changes", () => {
  const known = { design: skill(), testing: skill() }
  const merged = mergeSkills({ testing: skill(), mine: skill() }, known, {
    design: skill(),
    theirs: skill(),
  })
  expect(merged.file).toEqual({ mine: skill(), theirs: skill() })
  expect(merged.removed).toEqual(["testing"])
  expect(merged.wanted).toEqual({ theirs: skill() })
})

test("connecting removes nothing, and the repository's version wins", () => {
  const mine = { design: skill("a"), mine: skill() }
  const merged = mergeSkills(mine, {}, { design: skill("b") })
  expect(merged.removed).toEqual([])
  expect(merged.wanted).toEqual({ design: skill("b") })
  expect(merged.next).toEqual({ design: skill("b"), mine: skill() })
})

test("a version updated here wins over one removed elsewhere", () => {
  const merged = mergeSkills({ design: skill("b") }, { design: skill("a") }, {})
  expect(merged.file).toEqual({ design: skill("b") })
  expect(merged.removed).toEqual([])
})

test("an entry rcode can't read stays, and removes nothing here", () => {
  const known = { design: skill() }
  const file = { design: { version: 2 }, "": 1 }
  const merged = mergeSkills(known, known, file)
  expect(merged.file).toEqual(file)
  expect(merged.removed).toEqual([])
  expect(merged.known).toEqual(known)
})
