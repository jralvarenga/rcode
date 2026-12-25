import { GitBranch, GitBranchPlus } from "lucide-react"

import { type MenuGroup, SearchList } from "@/components/worktrees/search-list"
import { useBranches } from "@/hooks/chat/use-branches"
import { filterBranches, normalizeBranchName } from "@/lib/chat/branches"
import type { NewWorktree } from "@/models/chat"

/** A repository can have thousands. The search finds the rest. */
const MAX_BRANCHES = 50

interface Props {
  folder: string
  base: string | undefined
  /** The name of the new branch, unless it's named after the chat. */
  name: string | undefined
  onChange: (choice: NewWorktree) => void
  onDone: () => void
}

/** The new branch of a new worktree: its name and what it starts from. */
export function BaseList({ folder, base, name, onChange, onDone }: Props) {
  const { data } = useBranches(folder, true).branches

  function getGroups(query: string, typed: string): MenuGroup[] {
    const names = data?.names ?? []
    const created = normalizeBranchName(typed)
    const icon = <GitBranchPlus className="text-muted-foreground" />
    return [
      {
        items: "new branch".includes(query)
          ? [
              {
                id: "new",
                icon,
                label: "New branch",
                detail: name ? undefined : (
                  <span className="font-sans">Named after the chat</span>
                ),
                isSelected: !name,
                onSelect: () => onChange({ base }),
              },
            ]
          : [],
      },
      {
        label: "Start it from",
        items: filterBranches(names, query, base ?? "")
          .branches.slice(0, MAX_BRANCHES)
          .map((branch) => ({
            id: `from ${branch}`,
            icon: <GitBranch className="text-muted-foreground" />,
            label: branch,
            isMono: true,
            isSelected: branch === base,
            onSelect: () => onChange({ base: branch, branch: name }),
          })),
      },
      {
        items:
          created && !names.includes(created)
            ? [
                {
                  id: "create",
                  icon,
                  label: `Name it ${created}`,
                  onSelect: () => onChange({ base, branch: created }),
                },
              ]
            : [],
      },
    ]
  }

  return (
    <SearchList
      empty={data ? "Nothing matches." : "Reading branches…"}
      getGroups={getGroups}
      onDone={onDone}
      searchLabel="Find a branch or name the new one"
    />
  )
}
