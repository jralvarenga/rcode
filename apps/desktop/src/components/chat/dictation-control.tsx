import { InputGroupButton } from "@repo/ui/components/input-group"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/ui/components/tooltip"
import { Mic } from "lucide-react"

/** Shows the unavailable dictation affordance without starting a recording. */
export function DictationControl() {
  return (
    <Tooltip>
      <TooltipTrigger
        aria-disabled="true"
        aria-label="Dictation unavailable"
        render={
          <InputGroupButton
            className="size-7 shrink-0 cursor-default rounded-full"
            size="icon-sm"
            variant="secondary"
          />
        }
      >
        <Mic />
      </TooltipTrigger>
      <TooltipContent>Dictation isn’t available yet</TooltipContent>
    </Tooltip>
  )
}
