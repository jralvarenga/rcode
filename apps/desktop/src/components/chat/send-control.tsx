import { InputGroupButton } from "@repo/ui/components/input-group"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@repo/ui/components/tooltip"
import { cn } from "@repo/ui/lib/utils"
import { ArrowUp, AudioLines, Square } from "lucide-react"

interface Props {
  /** Whether there is a draft to send. */
  canSend: boolean
  /** Whether the agent is working. Without a draft, the button stops it. */
  isBusy: boolean
  onStop: () => void
}

type Action = "voice" | "send" | "stop"

const labels: Record<Action, string> = {
  voice: "Voice mode unavailable",
  send: "Send message",
  stop: "Stop",
}
const icons = [
  { action: "voice", icon: <AudioLines />, away: "-translate-y-1" },
  { action: "send", icon: <ArrowUp />, away: "translate-y-1.5" },
  {
    action: "stop",
    icon: <Square className="size-3 fill-current" />,
    away: "",
  },
] as const

/**
 * The round button at the end of the composer. It stays one element while its
 * icon turns from voice into send or stop, so it never blinks and keeps its
 * hover, and a change of mind halfway simply plays back.
 */
export function SendControl({ canSend, isBusy, onStop }: Props) {
  const action: Action = canSend ? "send" : isBusy ? "stop" : "voice"

  return (
    <Tooltip disabled={action === "send"}>
      <TooltipTrigger
        aria-disabled={action === "voice" ? "true" : undefined}
        aria-label={labels[action]}
        render={
          <InputGroupButton
            className={cn(
              "relative size-7 shrink-0 rounded-full",
              action === "voice" && "cursor-default"
            )}
            onClick={action === "stop" ? onStop : undefined}
            size="icon-sm"
            type={action === "send" ? "submit" : "button"}
            variant="default"
          />
        }
      >
        {icons.map(({ action: id, icon, away }) => (
          <span
            className={cn(
              "absolute inset-0 flex items-center justify-center transition-[opacity,scale,translate,filter] duration-200 ease-panel motion-reduce:transition-none",
              id !== action && `scale-50 opacity-0 blur-[2px] ${away}`
            )}
            key={id}
          >
            {icon}
          </span>
        ))}
      </TooltipTrigger>
      <TooltipContent>
        {action === "stop" ? "Stop (Esc)" : "Voice mode isn’t available yet"}
      </TooltipContent>
    </Tooltip>
  )
}
