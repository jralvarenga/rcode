import { Button } from "@repo/ui/components/button"
import { Sparkles, X } from "lucide-react"
import { useState } from "react"

import type { AgentAsk } from "@/hooks/pull-requests/use-ask-agent"

const HIDDEN_KEY = "rcode.pullRequests.askHidden"

interface Props {
  onAsk: (ask: AgentAsk) => void
  hasFailingChecks: boolean
}

/** Starts an agent on the pull request with one click. Hides for good. */
export function AskAgentBar({ onAsk, hasFailingChecks }: Props) {
  const [isHidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(HIDDEN_KEY) === "1"
    } catch {
      return false
    }
  })
  if (isHidden) return null

  return (
    <div className="flex animate-appear flex-wrap items-center gap-2 rounded-xl border border-primary/25 bg-primary/8 py-1.5 pr-1.5 pl-3 motion-reduce:animate-none">
      <Sparkles aria-hidden="true" className="size-4 shrink-0 text-primary" />
      <span className="min-w-0 flex-1 truncate text-sm">
        Ask an agent about this pull request
      </span>
      <span className="flex shrink-0 items-center gap-1">
        <Button
          className="bg-background"
          onClick={() => onAsk(hasFailingChecks ? "fixChecks" : "improve")}
          size="sm"
          variant="outline"
        >
          {hasFailingChecks ? "Fix the checks" : "Improve this code"}
        </Button>
        <Button
          className="bg-background"
          onClick={() => onAsk("review")}
          size="sm"
          variant="outline"
        >
          Help me review this PR
        </Button>
        <Button
          aria-label="Hide"
          onClick={() => {
            setHidden(true)
            try {
              localStorage.setItem(HIDDEN_KEY, "1")
            } catch {
              // It comes back next time, nothing else.
            }
          }}
          size="icon-sm"
          title="Hide"
          variant="ghost"
        >
          <X aria-hidden="true" />
        </Button>
      </span>
    </div>
  )
}
