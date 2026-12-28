import { isTauri } from "@tauri-apps/api/core"
import { open } from "@tauri-apps/plugin-dialog"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import { assertHere } from "@/lib/host/here"
import { invoke } from "@/lib/host/host"

const branchesSchema = z
  .object({
    current: z.string().nullable(),
    main: z.string().nullable(),
    names: z.array(z.string()),
  })
  .nullable()

export type Branches = NonNullable<z.infer<typeof branchesSchema>>

/** The last part of a path, which is what people call the folder. */
export function folderName(folder: string): string {
  return folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder
}

/** Writes a Windows path with `/`. Elsewhere, `\\` can be part of a name. */
function withSlashes(path: string): string {
  return /^[a-z]:\\/i.test(path) ? path.replaceAll("\\", "/") : path
}

/** The rest of a path inside a folder, or `undefined` when it's elsewhere. */
export function insideFolder(path: string, folder: string): string | undefined {
  const full = withSlashes(path)
  const root = withSlashes(folder)
  return full.startsWith(`${root}/`) ? full.slice(root.length + 1) : undefined
}

/** Shortens a path to what is inside the folder the agent works in. */
export function relativePath(path: string, folder: string | undefined): string {
  const inside = folder && insideFolder(path, folder)
  if (inside) return inside
  return withSlashes(path).replace(
    /^(?:[a-z]:)?\/(?:Users|home)\/[^/]+\//i,
    "~/"
  )
}

/** Asks for a folder with the system's own dialog. */
export async function pickFolder(): Promise<string | undefined> {
  if (!isTauri()) return undefined
  assertHere()
  const folder = await open({ directory: true, title: "Open folder" })
  return folder ?? undefined
}

/** Lists a folder's branches, or `null` when git doesn't track it. */
export async function fetchBranches(folder: string): Promise<Branches | null> {
  return branchesSchema.parse(await invoke("workspace_branches", { folder }))
}

/** The branch a folder was on at some moment, or `null` without git. */
export function fetchBranchAt(
  folder: string,
  at: Date
): Promise<string | null> {
  const args = { folder, at: at.getTime() }
  return callDesktop("workspace_branch_at", args, z.string().nullable())
}

/** Switches branches like `git switch`, which refuses to lose changes. */
export async function switchBranch(
  folder: string,
  name: string,
  create: boolean
): Promise<void> {
  await invoke("switch_branch", { folder, name, create })
}
