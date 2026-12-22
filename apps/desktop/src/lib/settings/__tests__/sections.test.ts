import { expect, test } from "bun:test"

import {
  searchSettings,
  settingsGroups,
  settingsSectionIds,
} from "@/lib/settings/sections"

const ids = (groups: ReturnType<typeof searchSettings>) =>
  groups.flatMap(({ sections }) => sections.map(({ id }) => id))

test("every id in the address has a section", () => {
  expect(ids([...settingsGroups]).toSorted()).toEqual(
    [...settingsSectionIds].toSorted()
  )
})

test("finds words in any order", () => {
  expect(ids(searchSettings("dark theme"))).toEqual(["appearance"])
  expect(ids(searchSettings("dark gitlab"))).toEqual([])
})
