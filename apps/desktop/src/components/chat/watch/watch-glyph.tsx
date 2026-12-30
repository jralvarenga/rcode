import { cn } from "@repo/ui/lib/utils"
import {
  CircleExclamationPoint,
  FileText,
  GitPullRequest,
  Globe,
  KeyRound,
  ListChecks,
  type LucideIcon,
  Microchip,
  ShieldQuestionMark,
  Split,
  SquareTerminal,
  Timer,
} from "lucide-react"

import { WebLinkIcon } from "@/components/chat/reply/web-link-icon"
import { describeWebLink } from "@/lib/chat/web-links"
import type { WatchOrigin, WatchStatus } from "@/models/watch"

export const watchIcons: Record<WatchOrigin["kind"], LucideIcon> = {
  pullRequest: GitPullRequest,
  checks: ListChecks,
  command: SquareTerminal,
  file: FileText,
  process: Microchip,
  url: Globe,
  timer: Timer,
  invalid: CircleExclamationPoint,
  task: Split,
  secret: KeyRound,
}

interface Props {
  kind: WatchOrigin["kind"]
  status?: WatchStatus
  /** The page it looks at, which shows its site's icon. */
  url?: string
  className?: string
}

/**
 * What a watch looks at, with a small signal in its corner while it watches:
 * a dot that sends out a slow ring, like a radar. Waiting for the person
 * swaps the icon for a question shield.
 */
export function WatchGlyph({ kind, status, url, className }: Props) {
  const web = url ? describeWebLink(url) : undefined
  const isWatching = status === "watching"
  const Icon = status === "approval" ? ShieldQuestionMark : watchIcons[kind]
  return (
    <span
      aria-hidden="true"
      className={cn("relative inline-flex size-4 shrink-0", className)}
    >
      {web && status !== "approval" ? (
        <WebLinkIcon
          className="text-muted-foreground"
          favicon={web.favicon}
          host={web.host}
        />
      ) : (
        <Icon
          className={cn(
            "size-4",
            status === "approval" ? "text-question" : "text-muted-foreground"
          )}
        />
      )}
      {isWatching && (
        <WatchSignal className="absolute -right-0.5 -bottom-0.5" />
      )}
    </span>
  )
}

interface SignalProps {
  className?: string
}

/** A dot in the `watching` color that pulses a ring out, slowly. */
export function WatchSignal({ className }: SignalProps) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative flex size-2 items-center justify-center",
        className
      )}
    >
      <span className="absolute inset-0 animate-ping rounded-full bg-watching/60 [animation-duration:2.4s] motion-reduce:animate-none" />
      <span className="relative size-1.5 rounded-full bg-watching ring-2 ring-background" />
    </span>
  )
}
