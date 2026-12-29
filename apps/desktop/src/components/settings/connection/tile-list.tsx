import { TabsList } from "@repo/ui/components/tabs"
import { cn } from "@repo/ui/lib/utils"
import type { ReactNode } from "react"

interface Props {
  label: string
  columns: 4 | 5 | 6
  children: ReactNode
}

/** Lays tiles out in one row, or in two when five or six don't fit. */
export function TileList({ label, columns, children }: Props) {
  return (
    <div className="@container">
      <TabsList
        aria-label={label}
        className={cn(
          "grid w-full gap-2 bg-transparent p-0 group-data-horizontal/tabs:h-auto",
          columns === 4 && "grid-cols-4",
          columns === 5 && "grid-cols-3 @xl:grid-cols-5",
          columns === 6 && "grid-cols-3 @xl:grid-cols-6"
        )}
      >
        {children}
      </TabsList>
    </div>
  )
}
