import { CodeBlockCopyButton } from "@repo/ui/components/code-block"
import { cn } from "@repo/ui/lib/utils"
import { PieceIn } from "@/components/chat/piece-in"
import { formatDuration } from "@/lib/chat/activity"
import { isWriting } from "@/lib/chat/written"
import type { ChatTurn } from "@/models/chat"

interface Props {
  turn: ChatTurn
  isLast: boolean
}

/** Copies a finished reply. Older ones show it when pointed at. */
export function ReplyActions({ turn, isLast }: Props) {
  const text = turn.parts
    .flatMap((part) =>
      part.type === "text" || part.type === "html" ? [part.text] : []
    )
    .join("\n\n")
  if (!text || turn.status === "running") return null

  return (
    <PieceIn
      className={cn(
        "-ml-1 flex h-6 items-center gap-1 text-xs text-muted-foreground transition-opacity duration-150 motion-reduce:transition-none",
        !isLast &&
          "opacity-0 group-focus-within/reply:opacity-100 group-hover/reply:opacity-100"
      )}
    >
      <CodeBlockCopyButton value={text} />
      {turn.endedAt && (
        <span className="tabular-nums">
          {formatDuration(turn.endedAt - turn.startedAt)}
        </span>
      )}
    </PieceIn>
  )
}
