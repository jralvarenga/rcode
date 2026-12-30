import { Button } from "@repo/ui/components/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible"
import { ChevronRight, Info } from "lucide-react"

import { ContextMeter } from "@/components/chat/context-meter"
import { ChatStorage } from "@/components/chat/workspace/chat-storage"
import { WorkspaceSection } from "@/components/chat/workspace/workspace-section"
import { useChatStorage } from "@/hooks/chat/use-chat-storage"
import { useCollapsed } from "@/hooks/use-collapsed"
import type { ContextUsage } from "@/models/agents/usage"

interface Props {
  chatId: string
  context: ContextUsage | undefined
}

/** A chat's context and storage, closed until someone opens them. */
export function MoreDetails({ chatId, context }: Props) {
  const collapsed = useCollapsed("workspace-details", true)
  // Read while it's closed too, so it opens at its full height at once.
  useChatStorage(chatId)

  return (
    <WorkspaceSection label="More details">
      <Collapsible {...collapsed}>
        <CollapsibleTrigger
          render={
            <Button
              className="group/more w-full justify-start gap-2 px-2 font-normal"
              size="sm"
              variant="ghost"
            />
          }
        >
          <Info aria-hidden="true" className="text-nav-projects" />
          More details
          <ChevronRight
            aria-hidden="true"
            className="ml-auto text-muted-foreground transition-[rotate] duration-250 ease-panel group-data-open/more:rotate-90 motion-reduce:transition-none"
          />
        </CollapsibleTrigger>
        <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-250 ease-panel data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
          <section aria-label="Context" className="px-2 pt-2 pb-3">
            <ContextMeter context={context} showBreakdown />
          </section>
          <ChatStorage chatId={chatId} />
        </CollapsibleContent>
      </Collapsible>
    </WorkspaceSection>
  )
}
