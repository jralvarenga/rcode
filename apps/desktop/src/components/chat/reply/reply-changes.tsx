import { Button } from "@repo/ui/components/button"
import { ItemGroup } from "@repo/ui/components/item"
import { cn } from "@repo/ui/lib/utils"
import { useMutation } from "@tanstack/react-query"
import { Rewind, Undo2 } from "lucide-react"
import { useMemo, useState } from "react"

import { PieceIn } from "@/components/chat/piece-in"
import { ChangedFile } from "@/components/chat/reply/changed-file"
import { LineCount } from "@/components/chat/reply/line-count"
import { useChatBusy } from "@/contexts/chat/busy-context"
import { useWorkspace } from "@/contexts/chat/workspace-context"
import { isWhole, joinEdits, listEdits } from "@/lib/chat/changes"
import type { FileDiff } from "@/models/agents/session"
import type { ChatTurn } from "@/models/chat"

/** More than this fold away, so a big change doesn't push the reply out. */
const MAX_FILES = 5

interface Props {
  turn: ChatTurn
  folder: string | undefined
  /** Left out when the files are on another computer. */
  onUndo: ((turnId: string) => Promise<void>) | undefined
  /** Asks to go back to before the message. Left out when there is none. */
  onRewind: ((turnId: string) => void) | undefined
}

/**
 * Every file a finished reply created, edited or deleted, each with its lines.
 * Undoing asks first, since it can't be taken back. Rewinding also takes back
 * the message, and what came after it.
 */
export function ReplyChanges({ turn, folder, onUndo, onRewind }: Props) {
  const workspace = useWorkspace()
  // Whether the agent is working, so files can't change under it.
  const isBusy = useChatBusy()
  const [showsAll, setShowsAll] = useState(false)
  // False after an answer, when the button that asked takes the focus back.
  const [isAsking, setIsAsking] = useState<boolean>()
  if (isBusy && isAsking !== undefined) setIsAsking(undefined)
  const undo = useMutation({
    mutationFn: async () => onUndo?.(turn.id),
    onSettled: () => setIsAsking(false),
    meta: { errorTitle: "Couldn’t undo the changes" },
  })
  const edits = useMemo(() => listEdits(turn), [turn])
  const files = useMemo(() => joinEdits(edits, folder), [edits, folder])
  if (turn.status === "running" || !files.length) return null

  const isUndone = turn.isUndone ?? false
  const comments = workspace && {
    chatId: workspace.chatId,
    place: `reply:${turn.id}` as const,
  }
  const [only] = files.length === 1 ? files : []
  const shown = showsAll ? files : files.slice(0, MAX_FILES)
  const hidden = files.length - shown.length
  const undoButton = onUndo &&
    !isUndone &&
    !isAsking &&
    edits.every(isWhole) && (
      <Button
        autoFocus={isAsking === false}
        className="text-muted-foreground hover:text-foreground"
        disabled={isBusy}
        onClick={() => setIsAsking(true)}
        size="xs"
        variant="ghost"
      >
        <Undo2 aria-hidden="true" />
        Undo
      </Button>
    )
  const actions = (undoButton || onRewind) && (
    <div className="mr-1.5 flex shrink-0 items-center">
      {undoButton}
      {onRewind && !isAsking && (
        <Button
          className="text-muted-foreground hover:text-foreground"
          disabled={isBusy}
          onClick={() => onRewind(turn.id)}
          size="xs"
          variant="ghost"
        >
          <Rewind aria-hidden="true" />
          Rewind
        </Button>
      )}
    </div>
  )
  const notice = isAsking ? (
    <div className="flex flex-wrap items-center gap-1.5 border-t bg-muted/30 py-1.5 pr-1.5 pl-3">
      <span className="mr-auto" role="status">
        {only ? undoQuestion(only) : "Put all of these files back?"}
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
        disabled={undo.isPending}
        onClick={() => undo.mutate()}
        size="xs"
        variant="destructive"
      >
        Undo changes
      </Button>
    </div>
  ) : null

  // One file needs no summary above it.
  if (only) {
    return (
      <PieceIn className="overflow-hidden rounded-xl border text-sm">
        <ItemGroup className="gap-0!">
          <ChangedFile
            action={actions}
            comments={comments}
            diff={only}
            isUndone={isUndone}
          />
        </ItemGroup>
        {notice}
      </PieceIn>
    )
  }

  return (
    <PieceIn className="overflow-hidden rounded-xl border text-sm">
      <div className="flex min-h-10 items-center gap-2 pl-3">
        <span className="font-medium">
          {files.length} files {isUndone ? "put back" : "changed"}
        </span>
        <LineCount
          added={files.reduce((sum, { added }) => sum + added, 0)}
          className={cn("mr-auto", isUndone && "opacity-60")}
          removed={files.reduce((sum, { removed }) => sum + removed, 0)}
        />
        {actions}
      </div>
      {notice}
      <ItemGroup className="gap-0! divide-y border-t">
        {shown.map((diff) => (
          <ChangedFile
            comments={comments}
            diff={diff}
            isUndone={isUndone}
            key={diff.path}
            most={Math.max(...files.map((file) => file.added + file.removed))}
          />
        ))}
      </ItemGroup>
      {files.length > MAX_FILES && (
        <Button
          aria-expanded={showsAll}
          className="w-full justify-start rounded-none border-0 border-t border-t-border px-3 font-normal text-muted-foreground"
          onClick={() => setShowsAll(!showsAll)}
          size="sm"
          variant="ghost"
        >
          {showsAll ? "Show fewer files" : `Show ${hidden} more files`}
        </Button>
      )}
    </PieceIn>
  )
}

/** Says what undoing does to the file, since it isn't the same for each. */
function undoQuestion({ change }: FileDiff): string {
  if (change === "created") return "Delete this new file?"
  if (change === "deleted") return "Bring this file back?"
  return "Put this file back?"
}
