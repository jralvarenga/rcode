import { cn } from "@repo/ui/lib/utils"
import { SquareTerminal } from "lucide-react"

import { AgentIcon } from "@/components/agent-icon"
import { WorkingRing } from "@/components/working-ring"
import { commandAgent } from "@/lib/terminal/describe"
import type { ListedTerminal } from "@/models/terminal"

interface Props {
  terminal: Pick<ListedTerminal, "command" | "conversation"> | undefined
  className?: string
}

/**
 * What runs in a terminal: an agent's own mark, the ring while that agent
 * works, or a terminal's.
 */
export function TerminalGlyph({ terminal, className }: Props) {
  if (terminal?.conversation?.isWorking) {
    return (
      <span aria-label="Working" className="flex shrink-0" role="img">
        <WorkingRing className={className} />
      </span>
    )
  }
  return <TerminalMark className={className} terminal={terminal} />
}

/** The same, always the mark, where there is room to say it works beside it. */
export function TerminalMark({ terminal, className }: Props) {
  const agent = commandAgent(terminal?.command ?? null)
  if (agent) return <AgentIcon agent={agent} className={className} />
  return (
    <SquareTerminal
      aria-hidden="true"
      className={cn("size-4 shrink-0 text-muted-foreground", className)}
    />
  )
}
