import { InputGroupButton } from "@repo/ui/components/input-group"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/ui/components/tooltip"
import { cn } from "@repo/ui/lib/utils"
import { ArrowUp, AudioLines } from "lucide-react"

interface Props {
  /** Whether there is a draft to send. Without one, this is the voice button. */
  canSend: boolean
}

const iconClass =
  "absolute inset-0 flex items-center justify-center transition-[opacity,scale,translate,filter] duration-200 ease-panel motion-reduce:transition-none"

/**
 * The round button at the end of the composer. It stays one element while its
 * icon turns from voice into send, so it never blinks and keeps its hover, and
 * a change of mind halfway simply plays back.
 */
export function SendControl({ canSend }: Props) {
  return (
    <Tooltip disabled={canSend}>
      <TooltipTrigger
        aria-disabled={canSend ? undefined : "true"}
        aria-label={canSend ? "Send message" : "Voice mode unavailable"}
        render={
          <InputGroupButton
            className={cn(
              "relative size-7 shrink-0 rounded-full",
              !canSend && "cursor-default"
            )}
            size="icon-sm"
            type={canSend ? "submit" : "button"}
            variant="default"
          />
        }
      >
        <span
          className={cn(
            iconClass,
            canSend && "-translate-y-1 scale-50 opacity-0 blur-[2px]"
          )}
        >
          <AudioLines />
        </span>
        <span
          className={cn(
            iconClass,
            !canSend && "translate-y-1.5 scale-50 opacity-0 blur-[2px]"
          )}
        >
          <ArrowUp />
        </span>
      </TooltipTrigger>
      <TooltipContent>Voice mode isn’t available yet</TooltipContent>
    </Tooltip>
  )
}
