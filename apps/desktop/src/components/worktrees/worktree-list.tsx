import { Button } from "@repo/ui/components/button"
import { Link } from "@tanstack/react-router"
import { Folder, FolderGit2, FolderPlus, LayoutList } from "lucide-react"

import { type MenuGroup, SearchList } from "@/components/worktrees/search-list"
import { useChatList } from "@/hooks/chat/use-chat-list"
import {
  checkedOut,
  findUsed,
  sortWorktrees,
  worktreeName,
} from "@/lib/worktrees/describe"
import { toWorkspace } from "@/lib/worktrees/workspace"
import type { Workspace } from "@/models/chat"
import type { Worktree } from "@/models/worktree"

interface Props {
  /** The project's folder. */
  folder: string
  worktrees: readonly Worktree[]
  value: Workspace
  onChange: (workspace: Workspace) => void
  /** What choosing one does, when it isn't changing this chat's place. */
  hint?: string
  onDone: () => void
}

/** Every worktree of a project, by name, and a way to a new one. */
export function WorktreeList({
  folder,
  worktrees,
  value,
  onChange,
  hint,
  onDone,
}: Props) {
  const { active, archived } = useChatList()
  // Only a listed project has a page.
  const project = [...active.projects, ...archived.projects].find(
    ({ folders }) => folders.includes(folder)
  )
  const used = findUsed(worktrees, value)

  function getGroups(query: string): MenuGroup[] {
    // Always there, after what matches a search.
    const created: MenuGroup = {
      items: [
        {
          id: "new",
          icon: <FolderPlus className="text-muted-foreground" />,
          label: "New worktree",
          isSelected: value.kind === "new",
          onSelect: () => onChange({ kind: "new" }),
        },
      ],
    }
    const found: MenuGroup = {
      items: sortWorktrees(worktrees)
        .filter(({ isMissing }) => !isMissing)
        .map((worktree) => ({
          id: worktree.path,
          icon: worktree.isCurrent ? (
            <Folder className="text-muted-foreground" />
          ) : (
            <FolderGit2 className="text-muted-foreground" />
          ),
          label: worktree.isCurrent ? "Main checkout" : worktreeName(worktree),
          detail: checkedOut(worktree),
          isSelected: worktree === used,
          onSelect: () => onChange(toWorkspace(worktree)),
        }))
        .filter(({ label, detail }) =>
          `${label} ${detail}`.toLowerCase().includes(query)
        ),
    }
    return query ? [found, created] : [created, found]
  }

  return (
    <SearchList
      empty="No worktree matches."
      footer={
        project && (
          <Button
            className="h-8 w-full justify-start gap-2.5 px-2 font-normal"
            onClick={onDone}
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
        )
      }
      getGroups={getGroups}
      onDone={onDone}
      searchLabel={hint ?? "Find a worktree"}
    />
  )
}
