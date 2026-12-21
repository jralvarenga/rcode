import { InputGroupButton } from "@repo/ui/components/input-group"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/ui/components/tooltip"
import { AudioLines, Mic } from "lucide-react"

interface Props {
  mode: "dictation" | "voice"
}

/** Shows the unavailable voice affordance without starting a recording. */
export function VoiceControl({ mode }: Props) {
  const voice = mode === "voice"
  const label = voice ? "Voice mode" : "Dictation"
  return (
    <Tooltip>
      <TooltipTrigger
        aria-disabled="true"
        aria-label={`${label} unavailable`}
        render={
          <InputGroupButton
            className="size-7 shrink-0 cursor-default rounded-full"
            size="icon-sm"
            variant={voice ? "default" : "secondary"}
          />
        }
      >
        {voice ? <AudioLines /> : <Mic />}
      </TooltipTrigger>
      <TooltipContent>{label} isn’t available yet</TooltipContent>
    </Tooltip>
  )
}
