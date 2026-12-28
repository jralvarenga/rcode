import { CalendarClock, CornerDownRight, Laptop } from "lucide-react"

import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useSettings } from "@/hooks/use-settings"
import { hasModifier } from "@/lib/platform"
import type { Sender } from "@/models/orchestration"

interface Props {
  sender: Sender
}

/** Says which chat or scheduled task sent a message, and opens it. */
export function SentBy({ sender }: Props) {
  const { goTo, openInBackground } = useTabActions()
  const settings = useSettings()
  const { id, kind, title, computerName } = sender
  const isChat = kind === "chat"
  if (computerName) {
    return (
      <p className="flex max-w-[85%] items-center gap-1.5 px-1 text-xs text-muted-foreground">
        <Laptop aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="truncate">
          From {title} on {computerName}
        </span>
      </p>
    )
  }
  const Icon = isChat ? CornerDownRight : CalendarClock
  return (
    <button
      className="flex max-w-[85%] cursor-default items-center gap-1.5 rounded-md px-1 text-xs text-muted-foreground transition-colors duration-100 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transition-none"
      onClick={(event) => {
        if (!isChat) settings.open("schedules")
        else if (hasModifier(event)) openInBackground(id)
        else void goTo(id)
      }}
      title={isChat ? "Open the chat that sent this" : "Open scheduled tasks"}
      type="button"
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="truncate">
        {isChat ? "From" : "Scheduled:"} {title}
      </span>
    </button>
  )
}
