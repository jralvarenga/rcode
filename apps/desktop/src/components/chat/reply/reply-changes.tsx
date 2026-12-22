import { Button } from "@repo/ui/components/button"
import { ItemGroup } from "@repo/ui/components/item"
import { cn } from "@repo/ui/lib/utils"
import { useMutation } from "@tanstack/react-query"
import { useMemo, useState } from "react"

import { PieceIn } from "@/components/chat/piece-in"
import { ChangedFile } from "@/components/chat/reply/changed-file"
import { LineCount } from "@/components/chat/reply/line-count"
import { countHidden, joinEdits, listEdits } from "@/lib/chat/changes"
import type { ChatTurn } from "@/models/chat"

/** More than this fold away, so a big change doesn't push the reply out. */
const MAX_FILES = 5

interface Props {
  turn: ChatTurn
  folder: string | undefined
  /** Whether the agent is working, so files can't change under it. */
  isBusy: boolean
  onUndo: (turnId: string) => Promise<void>
}

/**
 * Every file a finished reply created, edited or deleted, each with its lines.
 * Undoing asks first, since it can't be taken back.
 */
export function ReplyChanges({ turn, folder, isBusy, onUndo }: Props) {
  const [showsAll, setShowsAll] = useState(false)
  // False after an answer, when the button that asked takes the focus back.
  const [isAsking, setIsAsking] = useState<boolean>()
  if (isBusy && isAsking !== undefined) setIsAsking(undefined)
  const undo = useMutation({
    mutationFn: () => onUndo(turn.id),
    onSettled: () => setIsAsking(false),
  })
  const edits = useMemo(() => listEdits(turn.parts), [turn.parts])
  const files = useMemo(() => joinEdits(edits, folder), [edits, folder])
  if (turn.status === "running" || !files.length) return null

  const shown = showsAll ? files : files.slice(0, MAX_FILES)
  const hidden = files.length - shown.length
  const canUndo = !turn.isUndone && !edits.some(countHidden)

  return (
    <PieceIn className="overflow-hidden rounded-lg border text-sm">
      <div className="flex min-h-10 items-center gap-2 py-1.5 pr-1.5 pl-3">
        <span className="font-medium">
          {files.length} {files.length === 1 ? "file" : "files"}{" "}
          {turn.isUndone ? "put back" : "changed"}
        </span>
        <LineCount
          added={files.reduce((sum, { added }) => sum + added, 0)}
          className={cn(turn.isUndone && "opacity-50")}
          removed={files.reduce((sum, { removed }) => sum + removed, 0)}
        />
        {canUndo && (
          <div className="ml-auto flex items-center gap-1.5">
            {isAsking ? (
              <>
                <span className="text-muted-foreground" role="status">
                  Put these files back?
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
              </>
            ) : (
              <Button
                autoFocus={isAsking === false}
                disabled={isBusy}
                onClick={() => {
                  undo.reset()
                  setIsAsking(true)
                }}
                size="xs"
                variant="ghost"
              >
                Undo
              </Button>
            )}
          </div>
        )}
      </div>
      {undo.error && (
        <p
          className="border-t px-3 py-2 wrap-anywhere text-destructive"
          role="alert"
        >
          {undo.error.message}
        </p>
      )}
      <ItemGroup
        className={cn(
          "gap-0! divide-y border-t transition-opacity duration-200 motion-reduce:transition-none",
          turn.isUndone && "opacity-60"
        )}
      >
        {shown.map((diff) => (
          <ChangedFile diff={diff} key={diff.path} />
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
          {showsAll ? "Show fewer" : `Show ${hidden} more`}
        </Button>
      )}
    </PieceIn>
  )
}
