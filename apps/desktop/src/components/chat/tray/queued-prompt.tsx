import { Button } from "@repo/ui/components/button"
import { ArrowUp, CornerDownRight, X } from "lucide-react"

import type { Prompt } from "@/models/chat"

interface Props {
  prompt: Prompt
  /** Missing while the agent works, since it sends itself after that. */
  onSend: (() => void) | undefined
  onRemove: () => void
}

/** A follow-up that waits for the agent to finish. */
export function QueuedPrompt({ prompt, onSend, onRemove }: Props) {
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
      {onSend ? (
        <Button
          aria-label="Send now"
          onClick={onSend}
          size="icon-xs"
          variant="ghost"
        >
          <ArrowUp />
        </Button>
      ) : (
        <span className="text-xs text-muted-foreground">Up next</span>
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
