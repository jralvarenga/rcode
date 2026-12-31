import { Button } from "@repo/ui/components/button"
import { Marker, MarkerContent, MarkerIcon } from "@repo/ui/components/marker"
import { useState } from "react"

import { AgentIcon } from "@/components/agent-icon"
import { PieceIn } from "@/components/chat/piece-in"
import { useChatBusy } from "@/contexts/chat/busy-context"
import type { ChatModel } from "@/models/chat"

interface Props {
  /** The model that takes over from here. */
  model: ChatModel
  /** Left out where the chat can't change. */
  onRestore: (() => void) | undefined
}

/**
 * Marks where another model took over the chat. Restoring goes back to that
 * moment, which can't be undone, so it asks first.
 */
export function ModelCheckpoint({ model, onRestore }: Props) {
  // Whether the agent is working, so the chat can't change under it.
  const isBusy = useChatBusy()
  // False after a cancel, when the button that asked takes the focus back.
  const [isAsking, setIsAsking] = useState<boolean>()
  if (isBusy && isAsking !== undefined) setIsAsking(undefined)

  return (
    <PieceIn>
      <Marker variant="separator">
        <MarkerIcon>
          <AgentIcon agent={model.agent} />
        </MarkerIcon>
        <MarkerContent className="inline-flex items-center gap-2">
          {isAsking ? (
            <>
              <span role="status">
                Remove everything below? Changed files stay.
              </span>
              <Button
                autoFocus
                onClick={() => setIsAsking(false)}
                size="xs"
                variant="ghost"
              >
                Cancel
              </Button>
              <Button
                key="remove"
                onClick={onRestore}
                size="xs"
                variant="destructive"
              >
                Remove
              </Button>
            </>
          ) : (
            <>
              Switched to {model.name}
              {onRestore && (
                <Button
                  autoFocus={isAsking === false}
                  aria-label={`Restore the chat to before ${model.name}`}
                  disabled={isBusy}
                  key="restore"
                  onClick={() => setIsAsking(true)}
                  size="xs"
                  variant="outline"
                >
                  Restore
                </Button>
              )}
            </>
          )}
        </MarkerContent>
      </Marker>
    </PieceIn>
  )
}
