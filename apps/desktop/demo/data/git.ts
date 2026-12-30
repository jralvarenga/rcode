import type { FileDiff } from "@/models/agents/session"
import type { GitStatus } from "@/models/git"

import {
  emailReceipt,
  emailTheme,
  ordersSchema,
  shippingFix,
  toPatch,
  weeklyNaps,
} from "./diffs"
import { isOpened, openPull } from "./github"
import {
  checkedOut,
  descriptions,
  EMAILS_TREE,
  mainFolder,
  NAPS_TREE,
  ORDERS_TREE,
} from "./projects"

/** What each checkout changed since it left `main`. */
const changes: Record<string, FileDiff[]> = {
  [ORDERS_TREE]: [ordersSchema],
  [EMAILS_TREE]: [emailTheme, emailReceipt],
  [NAPS_TREE]: [weeklyNaps],
}

/** The ones whose changes aren't in a commit yet. */
const uncommitted = new Set<string>()
const unpushed = new Set<string>()

/** What is in the files an agent hasn't changed. */
const untouched = [shippingFix, ordersSchema, emailTheme, emailReceipt]

/** Puts what an agent edited in its checkout. */
export function recordEdit(folder: string, diff: FileDiff): void {
  const known = changes[folder] ?? []
  if (known.some(({ path }) => path === diff.path)) return
  changes[folder] = [...known, diff]
  uncommitted.add(folder)
}

const sum = (diffs: readonly FileDiff[], key: "added" | "removed") =>
  diffs.reduce((total, diff) => total + diff[key], 0)

export function changesOf(folder: string, withPatch: boolean) {
  const diffs = changes[folder] ?? []
  return {
    base: "main",
    patch: withPatch ? toPatch(diffs) : "",
    additions: sum(diffs, "added"),
    deletions: sum(diffs, "removed"),
    truncated: false,
  }
}

/** Reads one of the files the demo knows, as its checkout has it. */
export function readFile(folder: string, path: string) {
  const name = path.replace(`${folder}/`, "")
  if (name === "PROJECT.md") {
    return { path: name, text: descriptions[mainFolder(folder)] ?? "" }
  }
  const own = changes[folder]?.find((diff) => diff.path === name)
  const diff = own ?? untouched.find(({ path: known }) => known === name)
  if (!diff || (!own && diff.change === "created")) {
    throw new Error("The demo only has the files its agents work on.")
  }
  const gone = own ? "-" : "+"
  const text = diff.lines
    .filter((line) => !line.startsWith(gone))
    .map((line) => line.slice(1))
    .join("\n")
  return { path: name, text }
}

export const hasCommits = (folder: string) =>
  folder in changes && !uncommitted.has(folder)

export function changedFiles(folder: string): GitStatus["files"] {
  if (!uncommitted.has(folder)) return []
  return (changes[folder] ?? []).map(({ path, change }) => ({
    path,
    previousPath: null,
    status: change === "created" ? "untracked" : "modified",
  }))
}

export function gitStatus(folder: string): GitStatus {
  const branch = checkedOut.get(folder) ?? "main"
  const files = changedFiles(folder)
  return {
    root: folder,
    branch,
    defaultBranch: "main",
    head: "4be1f0c",
    files,
    operation: null,
    remote: "origin",
    hasRemote: true,
    host: "github",
    isPublished:
      branch === "main" || (hasCommits(folder) && !unpushed.has(folder)),
    ahead: unpushed.has(folder) ? 1 : 0,
    trackingKnown: true,
    behind: 0,
  }
}

export function commit(folder: string) {
  uncommitted.delete(folder)
  unpushed.add(folder)
  return { sha: "9c1d2ab" }
}

export function push(folder: string) {
  unpushed.delete(folder)
  return { remote: "origin", branch: checkedOut.get(folder) ?? "main" }
}

/** What a commit or a pull request would have, for the one who writes it. */
export function evidenceOf(folder: string) {
  const diffs = changes[folder] ?? []
  return {
    summary: diffs.map(({ path }) => path).join("\n"),
    patch: toPatch(diffs),
  }
}

export function createPull({
  folder,
  title,
  body,
  draft,
}: {
  folder: string
  title: string
  body: string
  draft: boolean
}) {
  const headRef = checkedOut.get(folder) ?? "main"
  const existed = isOpened(headRef)
  const url = openPull({
    title,
    body,
    headRef,
    repository: mainFolder(folder).split("/").at(-1),
    state: draft ? "draft" : "open",
    diffs: changes[folder] ?? [],
  })
  return { url, existed }
}
