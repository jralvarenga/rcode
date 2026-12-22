import { invoke, isTauri } from "@tauri-apps/api/core"
import { open } from "@tauri-apps/plugin-dialog"
import { z } from "zod"

const branchesSchema = z
  .object({ current: z.string().nullable(), names: z.array(z.string()) })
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

/** Shortens a path to what is inside the folder the agent works in. */
export function relativePath(path: string, folder: string | undefined): string {
  const full = withSlashes(path)
  const root = folder && withSlashes(folder)
  if (root && full.startsWith(`${root}/`)) return full.slice(root.length + 1)
  return full.replace(/^(?:[a-z]:)?\/(?:Users|home)\/[^/]+\//i, "~/")
}

/** Asks for a folder with the system's own dialog. */
export async function pickFolder(): Promise<string | undefined> {
  if (!isTauri()) return undefined
  const folder = await open({ directory: true, title: "Open folder" })
  return folder ?? undefined
}

/** Lists a folder's branches, or `null` when git doesn't track it. */
export async function fetchBranches(folder: string): Promise<Branches | null> {
  return branchesSchema.parse(await invoke("workspace_branches", { folder }))
}

/** Switches branches like `git switch`, which refuses to lose changes. */
export async function switchBranch(
  folder: string,
  name: string,
  create: boolean
): Promise<void> {
  await invoke("switch_branch", { folder, name, create })
}
