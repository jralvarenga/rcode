import { TabsList } from "@repo/ui/components/tabs"
import type { ReactNode } from "react"

interface Props {
  label: string
  children: ReactNode
}

/** Lays tiles out four to a row. */
export function TileList({ label, children }: Props) {
  return (
    <TabsList
      aria-label={label}
      className="grid w-full grid-cols-4 gap-2 bg-transparent p-0 group-data-horizontal/tabs:h-auto"
    >
      {children}
    </TabsList>
  )
}
