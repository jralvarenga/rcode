import { Spinner } from "@repo/ui/components/spinner"
import { cn } from "@repo/ui/lib/utils"

import { PieceIn } from "@/components/chat/piece-in"
import { WatchGlyph } from "@/components/chat/watch/watch-glyph"
import { ErrorDetails } from "@/components/error-details"
import { useWorkspace } from "@/contexts/chat/workspace-context"
import { useChatStore } from "@/lib/chat/store"
import { describeOutcome } from "@/lib/chat/watches/progress"
import { describeWatch, normalize, readSpec } from "@/lib/chat/watches/spec"
import { watchErrorTitle } from "@/lib/chat/watches/state"

interface Props {
  code: string
  turnId: string
  /** Whether the agent is still writing the block. */
  isIncomplete: boolean
}

/**
 * Where an agent's reply asked rcode to watch something: one quiet line in
 * place of the JSON it wrote, with how that watch stands now.
 */
export function WatchChip({ code, isIncomplete, turnId }: Props) {
  const chatId = useWorkspace()?.chatId
  const source = normalize(code)
  const watch = useChatStore((state) =>
    chatId
      ? state.chats[chatId]?.watches?.findLast(
          (item) => item.turnId === turnId && item.source === source
        )
      : undefined
  )
  const read = isIncomplete ? undefined : readSpec(source)
  const spec = watch?.spec ?? (read && "spec" in read ? read.spec : undefined)
  const error = read && "error" in read ? read.error : undefined
  const status = watch?.status
  const isOver = status && status !== "watching" && status !== "approval"
  const isBad = status === "failed" || (!watch && error)
  const why = status === "failed" ? (watch?.error ?? watch?.reason) : error

  const title = spec ? describeWatch(spec) : "Watch"
  const outcome = isIncomplete
    ? "Setting up…"
    : watch
      ? describeOutcome(watch)
      : error
        ? "Not started"
        : "Starts when the reply ends"

  return (
    <PieceIn>
      <div
        className={cn(
          "flex max-w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm ring-1 ring-foreground/10 transition-colors duration-250",
          status === "watching"
            ? "bg-watching/5 ring-watching/25"
            : "bg-muted/30"
        )}
      >
        {isIncomplete ? (
          <Spinner className="size-4 text-muted-foreground" />
        ) : (
          <WatchGlyph
            kind={isBad && !spec ? "invalid" : (spec?.kind ?? "invalid")}
            status={status}
            url={spec?.kind === "url" ? spec.url : undefined}
          />
        )}
        <span
          className={cn(
            "min-w-0 truncate font-medium",
            isOver && "text-muted-foreground"
          )}
        >
          {title}
        </span>
        <span
          className={cn(
            "ml-auto min-w-0 shrink truncate text-xs",
            status === "approval" ? "text-question" : "text-muted-foreground"
          )}
        >
          {outcome}
        </span>
        {isBad && why && (
          <ErrorDetails message={why} title={watchErrorTitle({ spec })} />
        )}
      </div>
    </PieceIn>
  )
}
