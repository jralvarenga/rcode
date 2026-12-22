import type { ComponentProps } from "react"
import type { ExtraProps } from "streamdown"

import { PieceIn } from "@/components/chat/piece-in"

/** Frames a table once, and scrolls it sideways when it's too wide. */
export function MarkdownTable({
  node: _node,
  children,
}: ComponentProps<"table"> & ExtraProps) {
  return (
    <PieceIn className="overflow-hidden rounded-lg border">
      <div className="scroll-fade-x overflow-x-auto">
        <table className="w-full border-collapse text-left text-sm [&_tbody]:border-t [&_td]:px-4 [&_td]:py-2 [&_th]:px-4 [&_th]:py-2 [&_th]:font-medium [&_thead]:bg-muted/50 [&_tr:not(:last-child)]:border-b">
          {children}
        </table>
      </div>
    </PieceIn>
  )
}
