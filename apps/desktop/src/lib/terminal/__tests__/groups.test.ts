import { expect, test } from "bun:test"

import {
  addTerminal,
  currentGroup,
  type Layout,
  reconcile,
  removeTerminal,
  selectTerminal,
  splitTerminal,
  stepFrom,
} from "@/lib/terminal/groups"

const empty: Layout = { groups: [], current: {} }
const open = (...ids: string[]) =>
  ids.reduce((layout, id) => addTerminal(layout, { id, scope: "chat" }), empty)
const panes = (layout: Layout, scope = "chat") =>
  currentGroup(layout, scope)?.panes.map(({ id }) => id)

test("a new terminal gets a tab, the lowest free number, and is shown", () => {
  const layout = open("a", "b", "c")
  expect(panes(layout)).toEqual(["c"])
  const reused = addTerminal(removeTerminal(layout, "b"), {
    id: "d",
    scope: "chat",
  })
  expect(currentGroup(reused, "chat")?.panes[0]?.number).toBe(2)
  expect(currentGroup(reused, "other")).toBeUndefined()
})

test("a split goes after the pane it came from, up to four", () => {
  let layout = splitTerminal(open("a"), "a", { id: "b" }, "row")
  layout = splitTerminal(layout, "a", { id: "c" }, "column")
  expect(panes(layout)).toEqual(["a", "c", "b"])
  expect(currentGroup(layout, "chat")).toMatchObject({
    direction: "column",
    activeId: "c",
  })
  layout = splitTerminal(layout, "b", { id: "d" }, "row")
  expect(splitTerminal(layout, "b", { id: "e" }, "row")).toBe(layout)
})

test("closing shows the next pane, then the next tab", () => {
  let layout = splitTerminal(open("a", "b"), "a", { id: "a2" }, "row")
  layout = removeTerminal(layout, "a2")
  expect(currentGroup(layout, "chat")?.activeId).toBe("a")
  layout = removeTerminal(layout, "a")
  expect(panes(layout)).toEqual(["b"])
  expect(removeTerminal(layout, "b")).toEqual(empty)
})

test("closing one that isn't shown leaves what is", () => {
  const layout = selectTerminal(open("a", "b", "c"), "b")
  expect(panes(removeTerminal(layout, "c"))).toEqual(["b"])
})

test("stepping goes around every terminal of the scope only", () => {
  let layout = splitTerminal(open("a", "b"), "a", { id: "a2" }, "row")
  layout = addTerminal(layout, { id: "x", scope: "other" })
  expect(stepFrom(layout, "a2", 1)).toBe("b")
  expect(stepFrom(layout, "b", 1)).toBe("a")
  expect(stepFrom(layout, "a", -1)).toBe("b")
  expect(stepFrom(layout, "gone", 1)).toBeUndefined()
})

test("reconciling drops ended ones, adopts others and keeps new ones", () => {
  const before = selectTerminal(open("ended", "alive"), "alive")
  const now = addTerminal(before, { id: "new", scope: "chat" })
  const layout = reconcile(now, new Set(["ended", "alive"]), [
    { id: "alive", scope: "chat" },
    { id: "lost", scope: "chat" },
  ])
  expect(
    layout.groups.flatMap((group) => group.panes.map((p) => p.id))
  ).toEqual(["alive", "new", "lost"])
  expect(panes(layout)).toEqual(["new"])
})
