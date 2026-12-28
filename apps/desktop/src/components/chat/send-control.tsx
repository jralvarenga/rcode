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
  /**
   * Whether the empty, idle button offers voice mode. Without it, that button
   * is a disabled send, for composers that have no voice mode at all.
   */
  hasVoice?: boolean
  /** Makes the button do nothing, as when the composer can't be used. */
  isDisabled?: boolean
  /** Names the send button for assistive technology. */
  sendLabel?: string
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
export function SendControl({
  canSend,
  isBusy,
  onStop,
  hasVoice = true,
  isDisabled = false,
  sendLabel = labels.send,
}: Props) {
  const action: Action =
    canSend || (!isBusy && !hasVoice) ? "send" : isBusy ? "stop" : "voice"
  const label = action === "send" ? sendLabel : labels[action]
  // Inside a tooltip, so it stays reachable: marked, not `disabled`.
  const isBlocked = isDisabled || (action === "send" && !canSend)

  return (
    <Tooltip disabled={action === "send"}>
      <TooltipTrigger
        aria-disabled={action === "voice" || isBlocked ? "true" : undefined}
        aria-label={label}
        render={
          <InputGroupButton
            className={cn(
              "relative size-7 shrink-0 rounded-full",
              action === "voice" && "cursor-default",
              isBlocked && "cursor-default opacity-50"
            )}
            onClick={(event) => {
              if (isBlocked) event.preventDefault()
              else if (action === "stop") onStop()
            }}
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
        {action === "stop" ? "Stop" : "Voice mode isn’t available yet"}
      </TooltipContent>
    </Tooltip>
  )
}
