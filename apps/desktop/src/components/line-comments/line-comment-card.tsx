import { Button } from "@repo/ui/components/button"
import { cn } from "@repo/ui/lib/utils"
import { MessageSquare, X } from "lucide-react"

import { PictureStrip } from "@/components/pictures/picture-strip"
import { splitPictures } from "@/lib/pictures/pending"

interface Props {
  text: string
  /** What happens with it next, or why it can't be sent. */
  note?: string
  isWarning?: boolean
  onRemove: () => void
}

/** A comment that waits to be sent, under the lines it's about. */
export function LineCommentCard({ text, note, isWarning, onRemove }: Props) {
  const { text: words, pictures, missing } = splitPictures(text)
  return (
    <div
      className="group/comment flex items-start gap-2 rounded-xl border border-dashed border-border bg-card py-2 pr-1.5 pl-3 font-sans text-sm whitespace-normal text-card-foreground"
      contentEditable={false}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <MessageSquare
        aria-hidden="true"
        className="mt-0.5 size-3.5 shrink-0 text-link"
      />
      <div className="min-w-0 flex-1 select-text selection:bg-link/25">
        {words && <p className="wrap-anywhere whitespace-pre-wrap">{words}</p>}
        <PictureStrip pictures={pictures} />
        {missing > 0 && (
          <p className="text-xs text-warning">
            Its pictures are gone, since rcode was closed. Remove it and write
            it again.
          </p>
        )}
        {note && (
          <p
            className={cn(
              "text-xs text-muted-foreground",
              isWarning && "text-warning"
            )}
          >
            {note}
          </p>
        )}
      </div>
      <Button
        aria-label="Remove comment"
        className="opacity-0 group-focus-within/comment:opacity-100 group-hover/comment:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
        onClick={onRemove}
        size="icon-xs"
        variant="ghost"
      >
        <X />
      </Button>
    </div>
  )
}
