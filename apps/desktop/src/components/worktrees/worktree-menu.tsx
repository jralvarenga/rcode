import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { Copy, Ellipsis } from "lucide-react"

import { openWorkspace, workspaceApps } from "@/lib/workspace-apps"
import type { Worktree } from "@/models/worktree"

interface Props {
  worktree: Worktree
  onError: (message: string) => void
}

/** What else can be done with a worktree's folder. */
export function WorktreeMenu({ worktree, onError }: Props) {
  const { folder, isMissing } = worktree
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
          workspaceApps.map(({ id, name, icon: Icon }) => (
            <DropdownMenuItem
              key={id}
              onSelect={() => {
                onError("")
                openWorkspace(folder, id).catch((error: Error) =>
                  onError(error.message)
                )
              }}
            >
              <Icon />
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
