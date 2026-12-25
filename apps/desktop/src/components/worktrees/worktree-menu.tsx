import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { Copy, Ellipsis, Trash2 } from "lucide-react"

import { openWorkspace, workspaceApps } from "@/lib/workspace-apps"
import type { Worktree } from "@/models/worktree"

interface Props {
  worktree: Worktree
  onRemove: () => void
  onError: (message: string) => void
}

/** What else can be done with a worktree's folder. */
export function WorktreeMenu({ worktree, onRemove, onError }: Props) {
  const { folder, isMain, isCurrent, isLocked, isMissing } = worktree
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
        {!isMain && !isCurrent && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={isLocked}
              onSelect={onRemove}
              variant="destructive"
            >
              <Trash2 />
              {isLocked ? "Locked by git" : "Remove worktree…"}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
