import { Marker, MarkerContent, MarkerIcon } from "@repo/ui/components/marker"
import { GitFork } from "lucide-react"

import { useTabActions } from "@/hooks/chat/use-chat-tabs"
import { useChatStore } from "@/lib/chat/store"
import type { BranchOrigin } from "@/models/chat"

interface Props {
  origin: BranchOrigin
}

/** Marks where a chat left the one it was branched off from, and opens that. */
export function BranchMarker({ origin }: Props) {
  const { chatId } = origin
  const { goTo, linkClick } = useTabActions()
  const source = useChatStore(
    ({ chats, saved }) => chats[chatId] ?? saved[chatId]
  )
  const title = source?.title ?? origin.title
  return (
    <Marker
      className="animate-appear motion-reduce:animate-none"
      variant="separator"
    >
      <MarkerIcon>
        <GitFork />
      </MarkerIcon>
      <MarkerContent className="flex min-w-0 items-center gap-1">
        <span className="shrink-0">Branched from</span>
        {source ? (
          <button
            className="min-w-0 cursor-default truncate rounded-sm text-foreground underline-offset-3 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
            onClick={(event) => {
              linkClick(chatId)(event)
              if (!event.defaultPrevented) void goTo(chatId)
            }}
            title={title}
            type="button"
          >
            {title}
          </button>
        ) : (
          <span className="truncate">{title}</span>
        )}
      </MarkerContent>
    </Marker>
  )
}
