import { Button } from "@repo/ui/components/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@repo/ui/components/collapsible"
import { Message, MessageContent } from "@repo/ui/components/message"
import { ArrowUpRight, ChevronDown } from "lucide-react"
import { memo } from "react"

import { WatchGlyph } from "@/components/chat/watch/watch-glyph"
import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import type { ChatTurn, Prompt } from "@/models/chat"
import type { WatchOrigin } from "@/models/watch"

interface Props {
  prompt: Prompt & { watch: WatchOrigin }
  turn: ChatTurn
}

/**
 * A message a watch sent in place of the person: what it watched and what
 * happened, small and on the person's side. What the agent read opens below.
 */
export const WatchMessage = memo(function WatchMessage({
  prompt,
  turn,
}: Props) {
  const { watch, text } = prompt
  const { openInTab } = useTabActions()
  const time = new Date(watch.at ?? turn.startedAt).toLocaleTimeString(
    undefined,
    {
      hour: "numeric",
      minute: "2-digit",
    }
  )
  return (
    <Message align="end" data-sent={prompt.id}>
      <MessageContent className="w-full items-end">
        <Collapsible className="w-full max-w-[85%] overflow-hidden rounded-2xl bg-muted/40 ring-1 ring-foreground/5">
          <CollapsibleTrigger className="group/watch flex w-full items-center gap-3 px-3.5 py-2.5 text-left outline-none focus-visible:bg-foreground/5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-background ring-1 ring-foreground/10">
              <WatchGlyph
                kind={watch.kind}
                url={
                  watch.kind === "url" ? `https://${watch.subject}` : undefined
                }
              />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className="truncate">{watch.subject}</span>
                <span aria-hidden="true">·</span>
                <span className="shrink-0 font-mono tabular-nums">{time}</span>
              </span>
              <span className="truncate">{watch.title}</span>
            </span>
            <ChevronDown
              aria-label="What the agent was told"
              className="size-4 shrink-0 text-muted-foreground transition-transform duration-250 ease-panel group-data-open/watch:rotate-180 motion-reduce:transition-none"
            />
          </CollapsibleTrigger>
          <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-250 ease-panel data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
            <div className="mx-3.5 mb-3 overflow-hidden rounded-lg bg-background/60 ring-1 ring-foreground/5">
              <pre className="max-h-60 scroll-fade overflow-auto px-3 py-2 font-mono text-xs whitespace-pre-wrap text-muted-foreground">
                {text}
              </pre>
            </div>
          </CollapsibleContent>
        </Collapsible>
        {watch.kind === "task" && (
          <Button
            className="text-muted-foreground"
            onClick={(event) => openInTab(watch.id, event)}
            size="xs"
            variant="ghost"
          >
            Open the task
            <ArrowUpRight />
          </Button>
        )}
      </MessageContent>
    </Message>
  )
})
