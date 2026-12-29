import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@repo/ui/components/empty"
import { Link2Off, Lock, TimerOff } from "lucide-react"

/** Why the chat can't be shown. */
export type Ending = "ended" | "used" | "invalid" | "none"

const endings = {
  ended: {
    Icon: TimerOff,
    title: "This chat isn’t shared anymore",
    text: "The link expired or the host stopped sharing. Ask them for a new one.",
  },
  used: {
    Icon: Lock,
    title: "This link was opened in another browser",
    text: "A guest link works in one browser. Ask the host for a new one.",
  },
  invalid: {
    Icon: Link2Off,
    title: "This link doesn’t work",
    text: "It may have been replaced by a newer one. Ask the host for a new link.",
  },
  none: {
    Icon: Link2Off,
    title: "Open the link you were sent",
    text: "This page shows a chat someone shared with you, from the link they sent.",
  },
} as const

interface Props {
  ending: Ending
}

/** A whole page that says why there's no chat. */
export function GuestNotice({ ending }: Props) {
  const { Icon, title, text } = endings[ending]
  return (
    <Empty className="min-h-svh">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icon />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{text}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}
