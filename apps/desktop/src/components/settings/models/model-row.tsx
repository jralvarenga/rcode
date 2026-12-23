import { Badge } from "@repo/ui/components/badge"
import { Button } from "@repo/ui/components/button"
import { cn } from "@repo/ui/lib/utils"
import { Star } from "lucide-react"

import { AgentIcon } from "@/components/agent-icon"
import { agentNames } from "@/lib/chat/options"
import type { ChatModel } from "@/models/chat"

interface Props {
  model: ChatModel
  isDefault: boolean
  isStarred: boolean
  /** Whether to show the provider, in a list that mixes them. */
  showsProvider?: boolean
  /** Whether its provider doesn't offer it now, so it can't be the default. */
  isUnavailable?: boolean
  onStar: () => void
  onMakeDefault: () => void
}

/** One model: its name and notes, a star, and a way to make it the default. */
export function ModelRow({
  model,
  isDefault,
  isStarred,
  showsProvider = false,
  isUnavailable = false,
  onStar,
  onMakeDefault,
}: Props) {
  const details = [
    showsProvider ? agentNames[model.agent] : null,
    isUnavailable ? "Unavailable now" : null,
    model.note,
    model.isDefault ? `${agentNames[model.agent]}’s default` : null,
  ].filter(Boolean)

  return (
    <li className="group/model flex min-h-12 items-center gap-3 rounded-lg px-3 py-1.5 transition-colors focus-within:bg-muted/50 hover:bg-muted/50">
      {showsProvider ? <AgentIcon agent={model.agent} /> : null}
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2">
          <span className="truncate" title={model.name}>
            {model.name}
          </span>
          {isDefault ? <Badge variant="secondary">Default</Badge> : null}
        </p>
        {details.length > 0 ? (
          <p className="truncate text-sm text-muted-foreground">
            {details.join(" · ")}
          </p>
        ) : null}
      </div>
      {isDefault || isUnavailable ? null : (
        <Button
          aria-label={`Make ${model.name} the default`}
          className="opacity-0 group-focus-within/model:opacity-100 group-hover/model:opacity-100 pointer-coarse:opacity-100"
          onClick={onMakeDefault}
          size="sm"
          variant="ghost"
        >
          Make default
        </Button>
      )}
      <Button
        aria-label={isStarred ? `Unstar ${model.name}` : `Star ${model.name}`}
        aria-pressed={isStarred}
        className={cn(
          "text-muted-foreground",
          !isStarred &&
            "opacity-0 group-focus-within/model:opacity-100 group-hover/model:opacity-100 pointer-coarse:opacity-100"
        )}
        onClick={onStar}
        size="icon-sm"
        variant="ghost"
      >
        <Star className={cn(isStarred && "fill-current text-foreground")} />
      </Button>
    </li>
  )
}
