import { Button } from "@repo/ui/components/button"
import { ChevronDown, GitBranch } from "lucide-react"

import { MenuPopover } from "@/components/worktrees/menu-popover"
import { SearchList } from "@/components/worktrees/search-list"
import { filterBranches } from "@/lib/chat/branches"

/** A repository can have thousands. The search finds the rest. */
const MAX_BRANCHES = 50

interface Props {
  base: string
  branches: readonly string[]
  isDisabled: boolean
  onChange: (base: string) => void
}

/** Finds the branch a pull request goes into. */
export function BasePicker({ base, branches, isDisabled, onChange }: Props) {
  return (
    <MenuPopover
      content={(close) => (
        <SearchList
          empty="Nothing matches."
          getGroups={(query) => [
            {
              items: filterBranches(branches, query, base)
                .branches.slice(0, MAX_BRANCHES)
                .map((name) => ({
                  id: name,
                  icon: <GitBranch className="text-muted-foreground" />,
                  label: name,
                  isMono: true,
                  isSelected: name === base,
                  onSelect: () => onChange(name),
                })),
            },
          ]}
          onDone={close}
          searchLabel="Find a branch"
        />
      )}
      trigger={
        <Button
          aria-label={`Into: ${base}`}
          className="max-w-48 shrink-0 rounded-md bg-muted px-2 font-mono text-xs font-normal"
          disabled={isDisabled}
          size="xs"
          type="button"
          variant="ghost"
        />
      }
    >
      <span className="truncate">{base}</span>
      <ChevronDown aria-hidden="true" className="text-muted-foreground" />
    </MenuPopover>
  )
}
