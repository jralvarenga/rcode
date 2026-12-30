import { Channel, isTauri } from "@tauri-apps/api/core"
import { homeDir, join } from "@tauri-apps/api/path"
import { open } from "@tauri-apps/plugin-dialog"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"

const iconSchema = z.string().startsWith("data:image/").nullable()

/** Asks for one or more folders with the system's own dialog. */
export async function pickFolders(): Promise<string[]> {
  if (!isTauri()) return []
  const title = "Choose the project’s folders"
  return (await open({ directory: true, multiple: true, title })) ?? []
}

/** The favicon, or another icon, in a project's folders, or `null` without any. */
export async function findFavicon(
  folders: readonly string[]
): Promise<string | null> {
  if (!isTauri()) return null
  return callDesktop("project_favicon", { folders }, iconSchema)
}

/** Where new folders and clones go until another place is chosen. */
export async function defaultParent(): Promise<string> {
  return isTauri() ? join(await homeDir(), "rcode") : "/Users/you/rcode"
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
