import type { FileDiffMetadata } from "@pierre/diffs"
import { create } from "zustand"
import { persist } from "zustand/middleware"

import type { ChangedFile } from "@/models/pull-request"

/** How many pull requests rcode keeps viewed files for, the latest last. */
const KEPT = 200

/** `changed` is a file that was viewed and changed since. */
export type ViewedState = "viewed" | "unviewed" | "changed"

/** Where the host doesn't say: each file's version when it was viewed. */
type LocalViewed = { files: Record<string, Record<string, string>> }

export const useLocalViewed = create<LocalViewed>()(
  persist((): LocalViewed => ({ files: {} }), {
    name: "rcode-viewed-files",
  })
)

/**
 * What the person pressed on a host that keeps viewed files, until the host's
 * answer has it. Only in memory: the host is the record.
 */
type Presses = { presses: Record<string, Record<string, boolean>> }

export const useViewedPresses = create<Presses>()(() => ({ presses: {} }))

/**
 * A file's version in the diff, so a file viewed and changed since shows as
 * changed. The blob ids of git's `index` line, or the shape of its hunks.
 */
export function fileRevision(file: FileDiffMetadata): string {
  if (file.prevObjectId || file.newObjectId) {
    return `${file.prevObjectId ?? ""}..${file.newObjectId ?? ""}`
  }
  const hunks = file.hunks.map(
    (hunk) =>
      `${hunk.deletionStart},${hunk.deletionLines},${hunk.additionStart},${hunk.additionLines}`
  )
  return `${file.type}:${hunks.join(";")}`
}

interface StateInput {
  /** What the host says, where it keeps them and lists the file. */
  host: ChangedFile["viewed"]
  /** What the person just pressed, before the host's answer has it. */
  pressed: boolean | undefined
  /** The version rcode kept when it was viewed, where the host doesn't. */
  kept: string | undefined
  /** Its version in the diff now, once the diff is read. */
  revision: string | undefined
  isOnHost: boolean
}

/** Whether a file is viewed, not viewed, or viewed and changed since. */
export function viewedState({
  host,
  pressed,
  kept,
  revision,
  isOnHost,
}: StateInput): ViewedState {
  if (pressed !== undefined) return pressed ? "viewed" : "unviewed"
  // A host only lists the first files. rcode keeps the rest.
  if (isOnHost && host !== undefined) {
    if (host === "viewed") return "viewed"
    return host === "dismissed" ? "changed" : "unviewed"
  }
  if (kept === undefined) return "unviewed"
  // Until the diff is read, a kept file counts as it was.
  return revision === undefined || kept === revision ? "viewed" : "changed"
}

interface Progress {
  viewed: number
  total: number
}

/** How many of the files are viewed. A changed one isn't. */
export function countViewed(
  states: ReadonlyMap<string, ViewedState>
): Progress {
  let viewed = 0
  for (const state of states.values()) if (state === "viewed") viewed++
  return { viewed, total: states.size }
}

/** Keeps one file's version as viewed on this computer, or forgets it. */
export function keepViewed(
  url: string,
  path: string,
  revision: string | undefined
): void {
  const { files } = useLocalViewed.getState()
  const { [url]: current = {}, ...others } = files
  const { [path]: _, ...rest } = current
  const next = revision === undefined ? rest : { ...rest, [path]: revision }
  const entries = Object.entries(others)
  if (Object.keys(next).length) entries.push([url, next])
  useLocalViewed.setState({ files: Object.fromEntries(entries.slice(-KEPT)) })
}

/** Holds what the person pressed until the host has it, or lets it go. */
export function press(
  url: string,
  path: string,
  on: boolean | undefined
): void {
  useViewedPresses.setState(({ presses }) => {
    const { [path]: _, ...rest } = presses[url] ?? {}
    return {
      presses: {
        ...presses,
        [url]: on === undefined ? rest : { ...rest, [path]: on },
      },
    }
  })
}
