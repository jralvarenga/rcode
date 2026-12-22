import { filterBranches } from "@/lib/chat/branches"
import { docsVaults, projects } from "@/lib/chat/options"

export type WorkspaceKind = "project" | "docs"

/** Where a new chat runs: a project's code or a docs vault. */
export type Workspace = {
  kind: WorkspaceKind
  name: string
}

export type WorkspaceGroup = {
  kind: WorkspaceKind
  label: string
  items: Workspace[]
}

const groups: WorkspaceGroup[] = [
  {
    kind: "project",
    label: "Projects",
    items: projects.map(({ name }) => ({ kind: "project", name })),
  },
  {
    kind: "docs",
    label: "Docs",
    items: docsVaults.map((name) => ({ kind: "docs", name })),
  },
]

/** Ranks matches inside each group and drops the groups without any. */
export function searchWorkspaces(query: string): WorkspaceGroup[] {
  return groups
    .map(({ kind, label, items }) => ({
      kind,
      label,
      items: filterBranches(
        items.map(({ name }) => name),
        query,
        ""
      ).branches.map((name) => ({ kind, name })),
    }))
    .filter(({ items }) => items.length > 0)
}
