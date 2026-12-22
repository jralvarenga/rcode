import { relativePath } from "@/lib/chat/workspaces"
import type { FileDiff } from "@/models/agents/session"
import type { ChatTurn } from "@/models/chat"

/**
 * Lists the edits a reply made. The ones its tools report, in order, unless
 * something it ran could have changed more.
 */
export function listEdits({
  parts,
  changes,
}: Pick<ChatTurn, "parts" | "changes">): FileDiff[] {
  if (changes) return changes
  return parts.flatMap((part) =>
    part.type === "tool" && part.tool.status === "done" ? part.tool.diffs : []
  )
}

/**
 * Joins edits into one diff per file. A file that was created and deleted
 * again is left out.
 */
export function joinEdits(
  edits: readonly FileDiff[],
  folder: string | undefined
): FileDiff[] {
  const files = new Map<string, FileDiff>()
  for (const edit of edits) {
    const path = relativePath(edit.path, folder)
    const before = files.get(path)
    if (!before) {
      files.set(path, { ...edit, path })
      continue
    }
    if (before.change === "created" && edit.change === "deleted") {
      files.delete(path)
      continue
    }
    files.set(path, {
      path,
      change: joinChanges(before.change, edit.change),
      lines: [...before.lines, "@@", ...edit.lines],
      // Later edits moved the lines of the earlier ones.
      starts: [],
      added: before.added + edit.added,
      removed: before.removed + edit.removed,
      isBinary: before.isBinary || edit.isBinary,
    })
  }
  return [...files.values()]
}

function joinChanges(
  first: FileDiff["change"],
  last: FileDiff["change"]
): FileDiff["change"] {
  if (last === "deleted" || first === "created") {
    return last === "deleted" ? "deleted" : "created"
  }
  return "edited"
}

/** Whether all of an edit is known, so it can be taken back. */
export function isWhole(diff: FileDiff): boolean {
  return !diff.isBinary && !countHidden(diff)
}

/** Counts the changed lines of a huge edit that weren't kept. */
export function countHidden({ lines, added, removed }: FileDiff): number {
  const shown = lines.filter((line) => /^[+-]/.test(line)).length
  return added + removed - shown
}

/**
 * Whether a diff needs its signs. A file that is all new or all gone doesn't,
 * unless it was also edited along the way.
 */
export function isMixed({ change, lines }: FileDiff): boolean {
  if (change === "edited") return true
  const sign = change === "created" ? "+" : "-"
  return !lines.every((line) => line.startsWith(sign))
}

type DiffLine = {
  /** `@` stands for the unchanged lines left out between two parts. */
  sign: "+" | "-" | " " | "@"
  text: string
  /** Missing for a removed line, which the new file doesn't have. */
  number?: number
}

/** Takes the lines of a diff apart and gives them their number in the file. */
export function numberLines({ lines, starts, change }: FileDiff): DiffLine[] {
  const parts = starts.values()
  let next = parts.next().value
  return lines.map((line) => {
    if (line === "@@") {
      next = parts.next().value
      return { sign: "@", text: "" }
    }
    const sign = line[0] === "+" || line[0] === "-" ? line[0] : " "
    const text = line.slice(1)
    if (next === undefined || (sign === "-" && change !== "deleted")) {
      return { sign, text }
    }
    return { sign, text, number: next++ }
  })
}
