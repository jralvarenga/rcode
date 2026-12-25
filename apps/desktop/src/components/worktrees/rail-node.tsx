import { cn } from "@repo/ui/lib/utils"

import { ChatActivity } from "@/components/sidebar/chat-activity"
import { findBusy } from "@/lib/chat/list"
import type { ListedChat } from "@/models/chat"

interface Props {
  /** The chats that work there. One at work takes the node's place. */
  chats?: readonly ListedChat[]
  /** `trunk` is the main checkout, and `new` one that isn't made yet. */
  kind: "trunk" | "worktree" | "missing" | "new"
  isSelected?: boolean
}

/** The point of a checkout on the branch rail. */
export function RailNode({ chats = [], kind, isSelected = false }: Props) {
  const busy = findBusy(chats)
  if (busy) return <ChatActivity chat={busy} />
  return (
    <span
      aria-hidden="true"
      className={cn(
        "size-2.5 rounded-full border-[1.5px] transition-colors duration-150 motion-reduce:transition-none",
        kind === "trunk" && "border-foreground/60 bg-foreground/60",
        kind === "worktree" && "border-foreground/60",
        kind === "missing" && "border-dashed border-warning",
        kind === "new" && "border-dashed border-foreground/60",
        isSelected && "border-foreground bg-foreground"
      )}
    />
  )
}
