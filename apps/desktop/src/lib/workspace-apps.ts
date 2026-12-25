import { Code2, Folder, type LucideIcon, Terminal } from "lucide-react"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import { isMacTauri } from "@/lib/platform"

type WorkspaceApp = { id: string; name: string; icon: LucideIcon }

/** The apps a folder opens in. */
export const workspaceApps: readonly WorkspaceApp[] = [
  { id: "cursor", name: "Cursor", icon: Code2 },
  { id: "vsCode", name: "VS Code", icon: Code2 },
  { id: "zed", name: "Zed", icon: Code2 },
  { id: "files", name: isMacTauri ? "Finder" : "File manager", icon: Folder },
  ...(isMacTauri ? [{ id: "terminal", name: "Terminal", icon: Terminal }] : []),
]

/** Opens a folder in one of the apps. */
export async function openWorkspace(
  folder: string,
  target: string
): Promise<void> {
  await callDesktop("open_workspace", { folder, target }, z.null())
}
