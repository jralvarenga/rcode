import {
  Cable,
  CalendarClock,
  CornerDownRight,
  Laptop,
  Workflow,
} from "lucide-react"

import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useSettings } from "@/hooks/use-settings"
import { runTab } from "@/lib/chat/tabs"
import { hasModifier } from "@/lib/platform"
import type { Sender } from "@/models/orchestration"

interface Props {
  sender: Sender
}

const kinds = {
  chat: {
    icon: CornerDownRight,
    prefix: "From",
    label: "Open the chat that sent this",
  },
  schedule: {
    icon: CalendarClock,
    prefix: "Scheduled:",
    label: "Open scheduled tasks",
  },
  workflow: {
    icon: Workflow,
    prefix: "Workflow:",
    label: "Open the run this is a step of",
  },
  outside: {
    icon: Cable,
    prefix: "From",
    label: "Open the apps that may use rcode",
  },
} as const

/**
 * Says which chat, scheduled task, workflow or outside app sent a message, and
 * opens it.
 */
export function SentBy({ sender }: Props) {
  const { goTo, openInBackground } = useTabActions()
  const settings = useSettings()
  const { id, kind, title, computerName } = sender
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
  const tab = kind === "workflow" ? runTab(id) : id
  const { icon: Icon, prefix, label } = kinds[kind]
  return (
    <button
      className="flex max-w-[85%] cursor-default items-center gap-1.5 rounded-md px-1 text-xs text-muted-foreground transition-colors duration-100 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transition-none"
      onClick={(event) => {
        if (kind === "schedule") settings.open("schedules")
        else if (kind === "outside") settings.open("outside")
        else if (hasModifier(event)) openInBackground(tab)
        else void goTo(tab)
      }}
      title={label}
      type="button"
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="truncate">
        {prefix} {title}
        {kind === "outside" && " (outside rcode)"}
      </span>
    </button>
  )
}
