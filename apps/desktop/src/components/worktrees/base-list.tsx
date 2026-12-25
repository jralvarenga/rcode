import { GitBranch } from "lucide-react"

import { SearchList } from "@/components/worktrees/search-list"
import { useBranches } from "@/hooks/chat/use-branches"
import { filterBranches } from "@/lib/chat/branches"

/** A repository can have thousands. The search finds the rest. */
const MAX_BRANCHES = 50

interface Props {
  folder: string
  value: string | undefined
  onChange: (base: string) => void
  onDone: () => void
}

/** Chooses the branch a new worktree's own branch starts from. */
export function BaseList({ folder, value, onChange, onDone }: Props) {
  const { data } = useBranches(folder, true).branches
  return (
    <SearchList
      empty={data ? "Nothing matches." : "Reading branches…"}
      footer={
        <p className="px-2 py-1 text-xs text-muted-foreground">
          The chat gets a new branch that starts from this one.
        </p>
      }
      getGroups={(query) => [
        {
          label: "Start from",
          items: filterBranches(data?.names ?? [], query, value ?? "")
            .branches.slice(0, MAX_BRANCHES)
            .map((name) => ({
              id: name,
              icon: <GitBranch className="text-muted-foreground" />,
              label: name,
              isMono: true,
              isSelected: name === value,
              onSelect: () => onChange(name),
            })),
        },
      ]}
      onDone={onDone}
      searchLabel="Find a branch"
    />
  )
}
