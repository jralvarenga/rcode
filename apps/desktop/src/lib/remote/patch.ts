import type { FileDiff } from "@/models/agents/session"

/** Writes a file's change the way git does, which apps draw diffs from. */
export function toPatch({ path, change, lines, starts }: FileDiff): string {
  const parts: string[][] = [[]]
  for (const line of lines) {
    if (line.startsWith("@@")) parts.push([])
    else parts.at(-1)?.push(line)
  }
  let shift = 0
  const hunks = parts
    .filter((part) => part.length)
    .map((part, index) => {
      const added = part.filter((line) => line.startsWith("+")).length
      const removed = part.filter((line) => line.startsWith("-")).length
      const before = part.length - added
      const after = part.length - removed
      const start = starts[index] ?? 1
      // Lines are counted in the new file, but for one that is gone.
      const isDeleted = change === "deleted"
      const oldStart = isDeleted ? start : Math.max(1, start - shift)
      shift += added - removed
      const from = range(change === "created" ? 0 : oldStart, before)
      return [`@@ -${from} +${range(isDeleted ? 0 : start, after)} @@`, ...part]
    })
  const name = path.replace(/^\/+/, "")
  return [
    `--- ${change === "created" ? "/dev/null" : `a/${name}`}`,
    `+++ ${change === "deleted" ? "/dev/null" : `b/${name}`}`,
    ...hunks.flat(),
    "",
  ].join("\n")
}

function range(start: number, count: number): string {
  return `${start},${count}`
}
