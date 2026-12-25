import { Button } from "@repo/ui/components/button"
import { cn } from "@repo/ui/lib/utils"
import { Link } from "@tanstack/react-router"
import {
  ChevronDown,
  Folder,
  FolderGit2,
  FolderPlus,
  LayoutList,
} from "lucide-react"

import { type MenuGroup, SearchMenu } from "@/components/worktrees/search-menu"
import { useChatList } from "@/hooks/chat/use-chat-list"
import { folderName } from "@/lib/chat/workspaces"
import {
  checkedOut,
  sortWorktrees,
  worktreeName,
} from "@/lib/worktrees/describe"
import type { Workspace } from "@/models/chat"
import type { Worktree } from "@/models/worktree"

interface Props {
  /** The project's folder. */
  folder: string
  worktrees: readonly Worktree[]
  value: Workspace
  onChange: (workspace: Workspace) => void
  triggerClassName: string
  /** What choosing one does, when it isn't changing this chat's place. */
  hint?: string
}

/** The place of a worktree, as a chat keeps it. */
export function toWorkspace(worktree: Worktree): Workspace {
  if (worktree.isCurrent) return { kind: "checkout" }
  const branch = worktree.branch ?? undefined
  return { kind: "worktree", path: worktree.folder, branch }
}

/** Chooses the worktree a chat works in, by name. */
export function WorktreePicker({
  folder,
  worktrees,
  value,
  onChange,
  triggerClassName,
  hint,
}: Props) {
  const { active, archived } = useChatList()
  // Only a listed project has a page.
  const project = [...active.projects, ...archived.projects].find(
    ({ folders }) => folders.includes(folder)
  )
  const used = worktrees.find((worktree) =>
    value.kind === "worktree"
      ? worktree.folder === value.path
      : value.kind === "checkout" && worktree.isCurrent
  )
  const name =
    value.kind === "checkout"
      ? "Main checkout"
      : value.kind === "new"
        ? "New worktree"
        : used
          ? worktreeName(used)
          : folderName(value.path)
  const Icon = value.kind === "checkout" ? Folder : FolderGit2

  function getGroups(query: string): MenuGroup[] {
    const isNewShown = "new worktree".includes(query)
    return [
      {
        items: isNewShown
          ? [
              {
                id: "new",
                icon: <FolderPlus className="text-muted-foreground" />,
                label: "New worktree",
                isSelected: value.kind === "new",
                onSelect: () => onChange({ kind: "new" }),
              },
            ]
          : [],
      },
      {
        items: sortWorktrees(worktrees)
          .filter(({ isMissing }) => !isMissing)
          .map((worktree) => ({
            id: worktree.path,
            icon: worktree.isCurrent ? (
              <Folder className="text-muted-foreground" />
            ) : (
              <FolderGit2 className="text-muted-foreground" />
            ),
            label: worktree.isCurrent
              ? "Main checkout"
              : worktreeName(worktree),
            detail: checkedOut(worktree),
            isSelected: worktree === used,
            onSelect: () => onChange(toWorkspace(worktree)),
          }))
          .filter(({ label, detail }) =>
            `${label} ${detail}`.toLowerCase().includes(query)
          ),
      },
    ]
  }

  return (
    <SearchMenu
      empty="No worktree matches."
      footer={
        project &&
        ((close) => (
          <Button
            className="h-8 w-full justify-start gap-2.5 px-2 font-normal"
            onClick={close}
            render={
              <Link
                params={{ projectId: project.id }}
                to="/projects/$projectId"
              />
            }
            size="sm"
            variant="ghost"
          >
            <LayoutList className="text-muted-foreground" />
            Manage worktrees
          </Button>
        ))
      }
      getGroups={getGroups}
      searchLabel={hint ?? "Find a worktree"}
      trigger={
        <Button
          aria-label={`Worktree: ${name}`}
          className={cn("min-w-0", triggerClassName)}
          size="sm"
          variant="ghost"
        />
      }
    >
      <Icon aria-hidden="true" className="shrink-0" />
      <span className="truncate">{name}</span>
      <ChevronDown
        aria-hidden="true"
        className="shrink-0 text-muted-foreground"
      />
    </SearchMenu>
  )
}
