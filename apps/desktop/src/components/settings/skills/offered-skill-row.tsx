import { Checkbox } from "@repo/ui/components/checkbox"
import { cn } from "@repo/ui/lib/utils"
import { useId } from "react"

import type { OfferedSkill } from "@/models/skills"

interface Props {
  skill: OfferedSkill
  isChosen: boolean
  isDisabled: boolean
  onChoose: (isChosen: boolean) => void
}

/** A skill of a repository, to choose unless there is one with its name. */
export function OfferedSkillRow({
  skill,
  isChosen,
  isDisabled,
  onChoose,
}: Props) {
  const id = useId()
  const { name, description, isAdded, isTaken } = skill
  const isHere = isAdded || isTaken
  return (
    <li>
      <label
        className={cn(
          "flex items-start gap-3 py-3",
          isHere ? "opacity-70" : "cursor-pointer"
        )}
        htmlFor={id}
      >
        <Checkbox
          checked={isChosen || isAdded}
          className="mt-0.5"
          disabled={isHere || isDisabled}
          id={id}
          onCheckedChange={(checked) => onChoose(checked === true)}
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="font-medium">{name}</span>
          <span className="line-clamp-2 text-muted-foreground">
            {description || "No description"}
          </span>
        </span>
        {isHere && (
          <span className="shrink-0 text-muted-foreground">
            {isAdded ? "Added" : "Already on this computer"}
          </span>
        )}
      </label>
    </li>
  )
}
