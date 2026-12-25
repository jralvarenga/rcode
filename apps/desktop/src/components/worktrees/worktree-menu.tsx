import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { Copy, Ellipsis } from "lucide-react"

import { EditorIcon } from "@/components/editor-icon"
import { useFolderApps } from "@/hooks/chat/use-folder-apps"
import { openFolder } from "@/lib/open-folder"
import type { Worktree } from "@/models/worktree"

interface Props {
  worktree: Worktree
}

/** What else can be done with a worktree's folder. */
export function WorktreeMenu({ worktree }: Props) {
  const { folder, isMissing } = worktree
  const { apps } = useFolderApps()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            aria-label="More actions"
            size="icon-sm"
            title="More"
            variant="ghost"
          />
        }
      >
        <Ellipsis />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        {!isMissing &&
          apps.map(({ id, name }) => (
            <DropdownMenuItem key={id} onSelect={() => openFolder(folder, id)}>
              <EditorIcon app={id} />
              Open in {name}
            </DropdownMenuItem>
          ))}
        <DropdownMenuItem
          onSelect={() =>
            void navigator.clipboard.writeText(folder).catch(() => undefined)
          }
        >
          <Copy />
          Copy path
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
