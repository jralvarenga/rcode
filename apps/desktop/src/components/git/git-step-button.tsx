import { Button } from "@repo/ui/components/button"
import { Spinner } from "@repo/ui/components/spinner"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/ui/components/tooltip"
import type { LucideIcon } from "lucide-react"

import type { StepState } from "@/lib/git/actions"

interface Props {
  label: string
  icon: LucideIcon
  state: StepState
  /** The next step, the one button that stands out. */
  isNext: boolean
  /** A git action of this checkout is running, from any button. */
  isBusy: boolean
  /** This button's own action is the one running. */
  isPending?: boolean
  onClick: () => void
}

/**
 * One of Commit, Push and Create PR. When it can't act it stays focusable, so
 * its tooltip says why with the pointer and the keyboard alike.
 */
export function GitStepButton({
  label,
  icon: Icon,
  state,
  isNext,
  isBusy,
  isPending = false,
  onClick,
}: Props) {
  const isDisabled = !state.isEnabled || isBusy
  return (
    <Tooltip disabled={state.isEnabled}>
      <TooltipTrigger
        render={
          <Button
            className="min-w-0 flex-auto data-disabled:opacity-50"
            disabled={isDisabled}
            focusableWhenDisabled
            onClick={onClick}
            size="sm"
            variant={isNext ? "default" : "outline"}
          />
        }
      >
        {isPending ? (
          <Spinner aria-label={`${label} in progress`} />
        ) : (
          <Icon aria-hidden="true" />
        )}
        <span className="truncate">{label}</span>
      </TooltipTrigger>
      <TooltipContent>{state.reason}</TooltipContent>
    </Tooltip>
  )
}
