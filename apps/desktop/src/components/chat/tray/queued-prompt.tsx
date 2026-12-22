import { Button } from "@repo/ui/components/button"
import { ArrowUp, CornerDownRight, X } from "lucide-react"

import { AgentIcon } from "@/components/agent-icon"
import type { Prompt } from "@/models/chat"

interface Props {
  prompt: Prompt
  /** Whether it goes to another model than the one that is answering. */
  switchesModel: boolean
  /** Whether the agent works. It sends itself after that. */
  isRunning: boolean
  /** Sends it now. While the agent works, that stops it first. */
  onSend: () => void
  onRemove: () => void
}

/** A follow-up that waits for the agent to finish, or steers it right away. */
export function QueuedPrompt({
  prompt,
  switchesModel,
  isRunning,
  onSend,
  onRemove,
}: Props) {
  const files = prompt.attachments.length
  return (
    <div className="flex h-9 items-center gap-2 rounded-xl bg-muted/60 pr-1 pl-3 text-sm">
      <CornerDownRight
        aria-hidden="true"
        className="size-3.5 shrink-0 text-muted-foreground"
      />
      <span className="min-w-0 flex-1 truncate">
        {prompt.text || `${files} ${files === 1 ? "file" : "files"}`}
      </span>
      {switchesModel ? (
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          <AgentIcon agent={prompt.model.agent} />
          {prompt.model.name}
        </span>
      ) : null}
      {isRunning ? (
        <Button
          onClick={onSend}
          size="xs"
          title="Stop the agent and send this now"
          variant="ghost"
        >
          Steer
        </Button>
      ) : (
        <Button
          aria-label="Send now"
          onClick={onSend}
          size="icon-xs"
          variant="ghost"
        >
          <ArrowUp />
        </Button>
      )}
      <Button
        aria-label="Remove follow-up"
        onClick={onRemove}
        size="icon-xs"
        variant="ghost"
      >
        <X />
      </Button>
    </div>
  )
}
