import { cn } from "@repo/ui/lib/utils"
import { Check, Minus, X } from "lucide-react"
import type { ReactNode } from "react"

import type { Chat } from "@/models/chat"

interface Props {
  chat: Chat
}

/** How the work in a chat stands: going on, waiting for an answer, or over. */
export function ChatActivity({ chat: { activity, status } }: Props) {
  if (activity === "running") {
    return (
      <svg
        aria-label="Working"
        className="size-4 animate-spin text-working [animation-duration:2.5s] motion-reduce:animate-none"
        fill="none"
        role="img"
        viewBox="0 0 16 16"
      >
        <circle
          cx="8"
          cy="8"
          pathLength={11}
          r="6"
          stroke="currentColor"
          strokeDasharray="0 1"
          strokeLinecap="round"
          strokeWidth="1.7"
        />
      </svg>
    )
  }
  if (activity === "waiting") {
    return (
      <Badge className="bg-question" label="Needs your answer">
        <svg aria-hidden="true" fill="none" viewBox="0 0 10 10">
          <path
            d="M3.4 3.7a1.6 1.6 0 1 1 2.5 1.3c-.6.4-.9.6-.9 1.2"
            stroke="currentColor"
            strokeLinecap="round"
            strokeWidth="1.3"
          />
          <circle cx="5" cy="8" fill="currentColor" r=".8" />
        </svg>
      </Badge>
    )
  }
  if (status === "completed") {
    return (
      <Badge className="bg-success" label="Finished">
        <Check aria-hidden="true" strokeWidth={4} />
      </Badge>
    )
  }
  if (status === "failed") {
    return (
      <Badge className="bg-destructive" label="Failed">
        <X aria-hidden="true" strokeWidth={4} />
      </Badge>
    )
  }
  if (status === "interrupted") {
    return (
      <Badge className="bg-muted-foreground/60" label="Stopped">
        <Minus aria-hidden="true" strokeWidth={4} />
      </Badge>
    )
  }
  return null
}

interface BadgeProps {
  label: string
  className: string
  children: ReactNode
}

function Badge({ label, className, children }: BadgeProps) {
  return (
    <span
      aria-label={label}
      className={cn(
        "flex size-3.5 items-center justify-center rounded-full text-background [&_svg]:size-2.5!",
        className
      )}
      role="img"
    >
      {children}
    </span>
  )
}
