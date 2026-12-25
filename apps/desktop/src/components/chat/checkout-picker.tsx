import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { ChevronDown, Folder, FolderGit, FolderGit2 } from "lucide-react"

import { folderName } from "@/lib/chat/workspaces"
import { worktreeName } from "@/lib/worktrees/describe"
import type { Workspace } from "@/models/chat"
import type { Worktree } from "@/models/worktree"

/** Paths are absolute, so neither can be one. */
const CHECKOUT = "checkout"
const NEW = "new"

interface Props {
  worktrees: readonly Worktree[]
  value: Workspace
  onChange: (workspace: Workspace) => void
  triggerClassName: string
}

/** Chooses whether a new chat works in the folder itself or in a worktree. */
export function CheckoutPicker({
  worktrees,
  value,
  onChange,
  triggerClassName,
}: Props) {
  const others = worktrees.filter(
    ({ isCurrent, isMissing }) => !isCurrent && !isMissing
  )
  const Icon =
    value.kind === "checkout"
      ? Folder
      : value.kind === "new"
        ? FolderGit2
        : FolderGit
  const name =
    value.kind === "checkout"
      ? "Current checkout"
      : value.kind === "new"
        ? "New worktree"
        : (value.branch ?? folderName(value.path))

  function choose(next: string): void {
    if (next === CHECKOUT) onChange({ kind: "checkout" })
    else if (next === NEW) onChange({ kind: "new" })
    else {
      const worktree = others.find(({ folder }) => folder === next)
      if (!worktree) return
      const branch = worktree.branch ?? undefined
      onChange({ kind: "worktree", path: worktree.folder, branch })
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Checkout: ${name}`}
        render={
          <Button className={triggerClassName} size="sm" variant="ghost" />
        }
      >
        <Icon aria-hidden="true" className="size-3 shrink-0" />
        <span className="truncate">{name}</span>
        <ChevronDown className="size-2.5 shrink-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="max-h-[min(20rem,var(--available-height))] w-72"
      >
        <DropdownMenuRadioGroup
          onValueChange={choose}
          value={value.kind === "worktree" ? value.path : value.kind}
        >
          <DropdownMenuRadioItem closeOnSelect value={CHECKOUT}>
            <Folder className="text-muted-foreground" />
            Current checkout
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem closeOnSelect value={NEW}>
            <FolderGit2 className="text-muted-foreground" />
            New worktree
          </DropdownMenuRadioItem>
          {others.length > 0 && <DropdownMenuSeparator />}
          {others.map((worktree) => (
            <DropdownMenuRadioItem
              closeOnSelect
              key={worktree.path}
              value={worktree.folder}
            >
              <FolderGit className="text-muted-foreground" />
              <span className="truncate font-mono" title={worktree.path}>
                {worktreeName(worktree)}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
