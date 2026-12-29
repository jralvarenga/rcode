import { Button } from "@repo/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/dropdown-menu"
import { cn } from "@repo/ui/lib/utils"
import { ChevronDown } from "lucide-react"

import { PriorityIcon } from "@/components/issues/priority-icon"
import { priorities, priorityName } from "@/lib/issues/trackers"
import type { TrackerId } from "@/models/issue"

interface Props {
  level: number | null
  tracker: TrackerId
  isDisabled?: boolean
  onChange: (level: number | null) => void
  className?: string
}

/** Chooses a priority, in the tracker's own words. */
export function PriorityMenu({
  level,
  tracker,
  isDisabled,
  onChange,
  className,
}: Props) {
  const levels = [...priorities.map((one) => one.level), null]
  const nameOf = (one: number | null) =>
    one === null ? "None" : priorityName(one, tracker)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            aria-label={`Priority: ${nameOf(level)}`}
            className={cn("justify-start gap-2 px-2 font-normal", className)}
            disabled={isDisabled}
            size="sm"
            type="button"
            variant="ghost"
          />
        }
      >
        <PriorityIcon level={level} tracker={tracker} />
        {nameOf(level)}
        <ChevronDown aria-hidden="true" className="text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-40">
        <DropdownMenuRadioGroup
          onValueChange={(value: string) => {
            const next = value ? Number(value) : null
            if (next !== level) onChange(next)
          }}
          value={level === null ? "" : String(level)}
        >
          {levels.map((one) => (
            <DropdownMenuRadioItem
              key={one}
              value={one === null ? "" : String(one)}
            >
              <PriorityIcon level={one} tracker={tracker} />
              {nameOf(one)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
