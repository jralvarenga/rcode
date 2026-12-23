import { expect, test } from "bun:test"

import { findNodes, knowledgeGraph, visibleGraph } from "@/lib/context/graph"

test("keeps valid links and finds a note by title, area and summary", () => {
  const graph = knowledgeGraph({
    nodes: [
      {
        id: "note",
        label: "Change history",
        community: 1,
        kind: "change",
        community_name: "Chat",
        summary: "Preserves drafts across restarts.",
      },
      {
        id: "file",
        label: "Add history export",
        community: 2,
        kind: "feature",
        community_name: "Exports",
      },
    ],
    links: [
      { source: "note", target: "file", relation: "changed" },
      { source: "note", target: "file", relation: "changed" },
      { source: "note", target: "missing", relation: "changed" },
    ],
  })
  expect(graph.connected.get("note")).toHaveLength(1)
  expect(findNodes(graph, "change history").map(({ id }) => id)).toEqual([
    "note",
  ])
  expect(findNodes(graph, "chat drafts").map(({ id }) => id)).toEqual(["note"])
  expect(visibleGraph(graph, new Set([1])).links).toEqual([])
  expect(visibleGraph(graph, new Set([1])).nodes.map(({ id }) => id)).toEqual([
    "file",
  ])
})

test("large overviews preserve small communities and can spotlight nodes omitted at first", () => {
  const graph = knowledgeGraph({
    nodes: [
      ...Array.from({ length: 2_000 }, (_, index) => ({
        id: `symbol-${index}`,
        label: `Symbol ${index.toString().padStart(4, "0")}`,
        community: 0,
        kind: "change",
      })),
      {
        id: "smaller-community",
        label: "Elsewhere",
        community: 1,
        kind: "feature",
      },
    ],
    links: [],
  })
  const overview = visibleGraph(graph, new Set())
  expect(overview.limited).toBe(true)
  expect(overview.nodes.some(({ id }) => id === "smaller-community")).toBe(true)
  expect(overview.nodes.some(({ id }) => id === "symbol-1999")).toBe(false)
  const spotlight = visibleGraph(graph, new Set(), "symbol-1999")
  expect(spotlight.nodes.some(({ id }) => id === "symbol-1999")).toBe(true)
  expect(spotlight.nodes.length).toBe(overview.nodes.length)
  expect(
    visibleGraph(graph, new Set([0]), "symbol-1999").nodes.map(({ id }) => id)
  ).toEqual(["smaller-community"])
})
