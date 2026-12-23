import { describe, expect, test } from "bun:test"

import {
  buildFileTree,
  flattenFileTree,
  folderPaths,
} from "@/lib/pull-requests/file-tree"

const file = (path: string, additions = 1, deletions = 0) => ({
  path,
  additions,
  deletions,
  change: "modified",
})

describe("buildFileTree", () => {
  test("joins folders that only hold one folder, and sums their lines", () => {
    const tree = buildFileTree([
      file("apps/desktop/src/b.ts", 3, 1),
      file("apps/desktop/src/a/x.ts", 2, 2),
      file("README.md", 1, 0),
    ])
    expect(tree.map((node) => [node.type, node.name])).toEqual([
      ["folder", "apps/desktop/src"],
      ["file", "README.md"],
    ])
    const [apps] = tree
    if (apps?.type !== "folder") throw new Error("expected a folder")
    expect([apps.additions, apps.deletions]).toEqual([5, 3])
    // Folders come before files.
    expect(apps.children.map(({ name }) => name)).toEqual(["a", "b.ts"])
  })

  test("lists files and folders in the order the tree shows them", () => {
    const tree = buildFileTree([
      file("z.ts"),
      file("src/b.ts"),
      file("src/a/c.ts"),
      file("docs/d.md"),
    ])
    expect(flattenFileTree(tree)).toEqual([
      "docs/d.md",
      "src/a/c.ts",
      "src/b.ts",
      "z.ts",
    ])
    expect(folderPaths(tree)).toEqual(["docs", "src", "src/a"])
  })
})
