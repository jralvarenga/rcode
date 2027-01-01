import { Upload } from "lucide-react"
import type { ReactNode } from "react"

import { useFileDrop } from "@/hooks/chat/use-file-drop"
import { addCommentFiles, type CommentTarget } from "@/lib/comments/drafts"

interface Props {
  /** The comment that takes the files, once this account may write one. */
  target: CommentTarget | undefined
  children: ReactNode
}

/** Takes files dropped anywhere on a page for the comment being written there. */
export function CommentDrop({ target, children }: Props) {
  const { isDragging, ...dropEvents } = useFileDrop((files, hasFolder) => {
    if (target) addCommentFiles(target, files, hasFolder)
  }, Boolean(target))
  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col"
      role="presentation"
      {...dropEvents}
    >
      {children}
      {isDragging && target && target.attaches !== "nothing" ? (
        <div className="pointer-events-none absolute inset-2 z-30 flex animate-in items-center justify-center gap-2 rounded-xl border border-dashed border-ring bg-background/85 text-sm font-medium duration-150 fade-in motion-reduce:animate-none">
          <Upload aria-hidden="true" className="size-4" />
          Drop to attach to your comment
        </div>
      ) : null}
    </div>
  )
}
