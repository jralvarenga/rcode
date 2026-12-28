import { isTauri } from "@tauri-apps/api/core"
import { open } from "@tauri-apps/plugin-dialog"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import { Channel } from "@/lib/host/channel"
import { assertHere } from "@/lib/host/here"

const foundIconsSchema = z.array(
  z.object({ path: z.string(), url: z.string() })
)

export type FoundIcon = z.infer<typeof foundIconsSchema>[number]

/** Asks for one or more folders with the system's own dialog. */
export async function pickFolders(): Promise<string[]> {
  if (!isTauri()) return []
  assertHere()
  const title = "Choose the project’s folders"
  return (await open({ directory: true, multiple: true, title })) ?? []
}

/** Finds the icons that are in a folder already, such as its favicon. */
export async function findIcons(folder: string): Promise<FoundIcon[]> {
  if (!isTauri()) return []
  return callDesktop("project_icons", { folder }, foundIconsSchema)
}

/** Where new folders and clones go until another place is chosen. */
export async function defaultParent(): Promise<string> {
  return isTauri()
    ? callDesktop("projects_folder", {}, z.string())
    : "/Users/you/rcode"
}

export function createFolder(parent: string, name: string): Promise<string> {
  const args = { parent, name }
  return callDesktop("create_project_folder", args, z.string())
}

interface CloneOptions {
  id: string
  url: string
  parent: string
  name: string
  /** Gets git's latest line, like `Receiving objects:  45% (9/20)`. */
  onProgress: (line: string) => void
}

/** Clones a repository and returns its folder. */
export function cloneRepository({
  onProgress,
  ...args
}: CloneOptions): Promise<string> {
  const progress = new Channel<unknown>((line) => {
    if (typeof line === "string") onProgress(line)
  })
  return callDesktop("clone_repository", { ...args, progress }, z.string())
}

export async function cancelClone(id: string): Promise<void> {
  await callDesktop("cancel_clone", { id }, z.null())
}
