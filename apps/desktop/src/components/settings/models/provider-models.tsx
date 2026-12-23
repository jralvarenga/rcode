import { Button } from "@repo/ui/components/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible"
import { Skeleton } from "@repo/ui/components/skeleton"
import { ChevronRight } from "lucide-react"
import { type ReactNode, useState } from "react"

import { AgentIcon } from "@/components/agent-icon"
import type { AgentModels } from "@/hooks/agents/use-agent-models"
import { useSettings } from "@/hooks/use-settings"
import { agentNames } from "@/lib/chat/options"
import type { ChatModel } from "@/models/chat"

const unready: Record<Exclude<AgentModels["state"], "ready">, string> = {
  loading: "Loading",
  notInstalled: "Not installed",
  signedOut: "Signed out",
  failed: "Couldn’t read its models",
}

interface Props {
  agent: AgentModels
  /** Its models that match the search. */
  models: ChatModel[]
  /** Whether a search is on, which keeps every group open. */
  isSearching: boolean
  renderModel: (model: ChatModel) => ReactNode
}

/** A provider's models under a header, folded until it's opened. */
export function ProviderModels({
  agent,
  models,
  isSearching,
  renderModel,
}: Props) {
  const [open, setOpen] = useState(false)
  const { open: openSettings } = useSettings()
  const name = agentNames[agent.id]

  if (agent.state !== "ready") {
    return (
      <div className="flex min-h-10 items-center gap-2.5 px-3">
        <AgentIcon agent={agent.id} className="opacity-50 grayscale" />
        <span className="font-medium">{name}</span>
        <span className="flex-1 truncate text-sm text-muted-foreground">
          {unready[agent.state]}
        </span>
        {agent.state === "loading" ? (
          <Skeleton className="h-4 w-16" />
        ) : (
          <Button
            onClick={() => openSettings("providers")}
            size="sm"
            variant="ghost"
          >
            Set up
          </Button>
        )}
      </div>
    )
  }

  return (
    <Collapsible
      onOpenChange={setOpen}
      open={isSearching || open}
      render={<section aria-label={name} />}
    >
      <CollapsibleTrigger
        render={
          <Button
            className="group/provider h-10 w-full justify-start gap-2.5 px-3 font-medium"
            variant="ghost"
          />
        }
      >
        <AgentIcon agent={agent.id} />
        {name}
        <span className="font-normal text-muted-foreground tabular-nums">
          {models.length}
        </span>
        <ChevronRight
          aria-hidden="true"
          className="ml-auto text-muted-foreground transition-[rotate] duration-250 ease-panel group-data-open/provider:rotate-90 motion-reduce:transition-none"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-250 ease-panel data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
        {models.length > 0 ? (
          <ul className="flex flex-col pl-6">{models.map(renderModel)}</ul>
        ) : (
          <p className="px-9 py-2 text-sm text-muted-foreground">
            {name} lists no models.
          </p>
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}
