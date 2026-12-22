import type { ReactNode } from "react"

import { PieceIn } from "@/components/chat/piece-in"

interface Props {
  children: ReactNode
}

/** Opens a gap above the composer and lets its content rise into it. */
export function TrayItem({ children }: Props) {
  return (
    <div className="grid grid-rows-[1fr] transition-[grid-template-rows] duration-300 ease-panel motion-reduce:transition-none starting:grid-rows-[0fr]">
      <div className="-mx-1 min-h-0 overflow-hidden px-1">
        <PieceIn className="pt-px pb-2">{children}</PieceIn>
      </div>
    </div>
  )
}
