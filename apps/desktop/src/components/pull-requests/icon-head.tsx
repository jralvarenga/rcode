import { TableHead } from "@repo/ui/components/table"
import type { ReactNode } from "react"

interface Props {
  label: string
  className?: string
  children: ReactNode
}

/** A narrow column named by its icon, and in words on hover. */
export function IconHead({ label, className, children }: Props) {
  return (
    <TableHead className={className} title={label}>
      <span className="flex justify-center text-muted-foreground [&>svg]:size-4">
        {children}
        <span className="sr-only">{label}</span>
      </span>
    </TableHead>
  )
}
