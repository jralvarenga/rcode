import { useNavigate } from "@tanstack/react-router"
import { CalendarClock, CornerDownRight, Workflow } from "lucide-react"

import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useSettings } from "@/hooks/use-settings"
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
} as const

/** Says which chat, scheduled task or workflow sent a message, and opens it. */
export function SentBy({ sender }: Props) {
  const { goTo, openInBackground } = useTabActions()
  const settings = useSettings()
  const { id, kind, title } = sender
  const navigate = useNavigate()
  const { icon: Icon, prefix, label } = kinds[kind]
  return (
    <button
      className="flex max-w-[85%] cursor-default items-center gap-1.5 rounded-md px-1 text-xs text-muted-foreground transition-colors duration-100 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transition-none"
      onClick={(event) => {
        if (kind === "schedule") settings.open("schedules")
        else if (kind === "workflow") {
          void navigate({ to: "/workflows", search: { run: id } })
        } else if (hasModifier(event)) openInBackground(id)
        else void goTo(id)
      }}
      title={label}
      type="button"
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      <span className="truncate">
        {prefix} {title}
      </span>
    </button>
  )
}
