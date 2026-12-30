import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import { askFolders } from "@/lib/host/ask-folder"
import { Channel } from "@/lib/host/channel"

const iconSchema = z.string().startsWith("data:image/").nullable()

/** Asks for one or more folders of the chats' computer. */
export async function pickFolders(): Promise<string[]> {
  if (!isTauri()) return []
  return askFolders("Choose the project’s folders", true)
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
