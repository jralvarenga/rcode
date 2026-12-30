import { cn } from "@repo/ui/lib/utils"
import { Code2, Folder, Terminal } from "lucide-react"

import antigravity from "@/assets/agents/antigravity.svg"
import cursor from "@/assets/editors/cursor.svg"
import devin from "@/assets/editors/devin.svg"
import fileExplorer from "@/assets/editors/file-explorer.svg"
import finder from "@/assets/editors/finder.svg"
import kiro from "@/assets/editors/kiro.svg"
import trae from "@/assets/editors/trae.svg"
import vsCode from "@/assets/editors/vscode.svg"
import vsCodeInsiders from "@/assets/editors/vscode-insiders.svg"
import vsCodium from "@/assets/editors/vscodium.svg"
import windsurf from "@/assets/editors/windsurf.svg"
import zed from "@/assets/editors/zed.svg"
import { isDesktopApp, isMacTauri, isWindows } from "@/lib/platform"

/** The marks with a single color, drawn in the text's. */
const masks: Record<string, string> = { cursor, windsurf, zed }

const images: Record<string, string> = {
  antigravity,
  devin,
  kiro,
  trae,
  vsCode,
  vsCodeInsiders,
  vsCodium,
  // Linux has many file managers, so it keeps the folder below.
  ...(isMacTauri && { files: finder }),
  ...(isDesktopApp && isWindows && { files: fileExplorer }),
}

const symbols: Record<string, typeof Code2> = {
  files: Folder,
  terminal: Terminal,
}

interface Props {
  /** An editor's id, `files` or `terminal`. */
  app: string | undefined
  className?: string
}

/** The mark of an app folders open in. */
export function EditorIcon({ app = "", className }: Props) {
  const mask = masks[app]
  if (mask) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "size-4 shrink-0 bg-current mask-contain mask-center mask-no-repeat",
          className
        )}
        style={{ maskImage: `url("${mask}")` }}
      />
    )
  }
  const image = images[app]
  if (image) {
    return (
      <img
        alt=""
        className={cn("size-4 shrink-0 object-contain", className)}
        draggable={false}
        src={image}
      />
    )
  }
  const Icon = symbols[app] ?? Code2
  return (
    <Icon aria-hidden="true" className={cn("size-4 shrink-0", className)} />
  )
}
