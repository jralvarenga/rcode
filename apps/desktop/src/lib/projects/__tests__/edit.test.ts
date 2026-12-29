import { expect, test } from "bun:test"

import { applyEdit } from "@/lib/projects/edit"

const icon = { kind: "symbol", name: "box", color: "blue" } as const
const red = { ...icon, color: "red" } as const
const before = { name: "Web", icon, folders: ["/a", "/b"], isSynced: undefined }

test("an edit keeps what a sync changed meanwhile", () => {
  const current = {
    name: "Shop",
    icon,
    folders: ["/a"],
    isSynced: false,
  }
  expect(applyEdit(before, { ...before, icon: red }, current)).toEqual({
    ...current,
    icon: red,
  })
})

test("what someone changed wins", () => {
  const after = { name: "Mine", icon, folders: ["/b", "/c"], isSynced: false }
  const current = { ...before, name: "Shop", folders: ["/a", "/b", "/d"] }
  expect(applyEdit(before, after, current)).toEqual({
    ...after,
    folders: ["/b", "/c", "/d"],
  })
})

test("a project is never left without a folder", () => {
  const after = { ...before, folders: ["/a"] }
  const current = { ...before, folders: ["/b"] }
  expect(applyEdit(before, after, current).folders).toEqual(["/a"])
})

test("the folders keep the order they were given", () => {
  const after = { ...before, folders: ["/b", "/a"] }
  expect(applyEdit(before, after, before).folders).toEqual(["/b", "/a"])
})
