import { Input } from "@repo/ui/components/input"
import { RadioGroup, RadioGroupItem } from "@repo/ui/components/radio-group"
import { useId } from "react"

import { SideGroup } from "@/components/git/side-group"

export type CommitPlace = "new" | "current"

interface Props {
  /** The default branch, which is checked out. */
  branch: string
  place: CommitPlace
  name: string
  onPlaceChange: (place: CommitPlace) => void
  onNameChange: (name: string) => void
}

/** Whether a commit goes on the default branch or on a new one. */
export function BranchChoice({
  branch,
  place,
  name,
  onPlaceChange,
  onNameChange,
}: Props) {
  const id = useId()
  return (
    <SideGroup className="shrink-0" title="Commit to">
      <RadioGroup
        aria-label="Commit to"
        className="gap-1"
        onValueChange={(value) => onPlaceChange(value as CommitPlace)}
        value={place}
      >
        <label className="flex h-7 items-center gap-2" htmlFor={`${id}-new`}>
          <RadioGroupItem id={`${id}-new`} value="new" />A new branch
        </label>
        {place === "new" && (
          <Input
            aria-label="New branch name"
            className="mb-1 h-8 font-mono md:text-xs"
            onChange={(event) => onNameChange(event.target.value)}
            spellCheck={false}
            value={name}
          />
        )}
        <label
          className="flex h-7 min-w-0 items-center gap-2"
          htmlFor={`${id}-current`}
        >
          <RadioGroupItem id={`${id}-current`} value="current" />
          <span className="truncate font-mono text-xs">{branch}</span>
          <span className="shrink-0 text-xs text-muted-foreground">
            default
          </span>
        </label>
      </RadioGroup>
    </SideGroup>
  )
}
