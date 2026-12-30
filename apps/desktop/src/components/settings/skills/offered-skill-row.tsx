import { Checkbox } from "@repo/ui/components/checkbox"
import { cn } from "@repo/ui/lib/utils"
import type { KeyboardEvent } from "react"

import { isFree } from "@/lib/skills/search"
import type { OfferedSkill } from "@/models/skills"

interface Props {
  skill: OfferedSkill
  isChosen: boolean
  /** Whether it's the one being read. */
  isOpen: boolean
  isDisabled: boolean
  onOpen: () => void
  onToggle: () => void
}

/** A skill of a repository: its name opens it, and its checkbox chooses it. */
export function OfferedSkillRow({
  skill,
  isChosen,
  isOpen,
  isDisabled,
  onOpen,
  onToggle,
}: Props) {
  const { name, isAdded, isTaken } = skill
  const isHere = !isFree(skill)

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key !== " ") return
    event.preventDefault()
    if (!isHere && !isDisabled) onToggle()
  }

  return (
    <li
      className={cn(
        "flex h-9 shrink-0 items-center gap-3 rounded-lg pl-3 transition-colors duration-100",
        isOpen ? "bg-accent" : "hover:bg-accent/50"
      )}
    >
      <Checkbox
        aria-label={`Choose ${name}`}
        checked={isChosen || isAdded}
        disabled={isHere || isDisabled}
        onCheckedChange={onToggle}
        tabIndex={-1}
      />
      <button
        aria-current={isOpen}
        aria-keyshortcuts="Space"
        className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg pr-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        data-skill={name}
        onClick={onOpen}
        onFocus={onOpen}
        onKeyDown={onKeyDown}
        tabIndex={isOpen ? 0 : -1}
        type="button"
      >
        <span
          className={cn(
            "min-w-0 flex-1 truncate",
            isHere && "text-muted-foreground"
          )}
        >
          {name}
          {isChosen && <span className="sr-only">, chosen</span>}
        </span>
        {isHere && (
          <span className="shrink-0 text-xs text-muted-foreground">
            {isAdded ? "Added" : isTaken ? "Yours" : "Name taken"}
          </span>
        )}
      </button>
    </li>
  )
}
