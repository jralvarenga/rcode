import { TableHead } from "@repo/ui/components/table"
import { cn } from "@repo/ui/lib/utils"
import { ChevronDown, ChevronsUpDown, ChevronUp } from "lucide-react"

interface Props {
  label: string
  /** Which way the table is sorted by it. Missing while it isn't. */
  isDescending: boolean | undefined
  onSort: () => void
  isAtEnd?: boolean
  className?: string
}

/** A column's name, which sorts the table by it. */
export function SortHead({
  label,
  isDescending,
  onSort,
  isAtEnd = false,
  className,
}: Props) {
  const isSorted = isDescending !== undefined
  const Icon = !isSorted
    ? ChevronsUpDown
    : isDescending
      ? ChevronDown
      : ChevronUp
  return (
    <TableHead
      aria-sort={
        isSorted ? (isDescending ? "descending" : "ascending") : "none"
      }
      className={className}
    >
      <button
        className={cn(
          "-mx-1 flex items-center gap-1 rounded-md px-1 py-0.5 font-normal text-muted-foreground transition-colors duration-100 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 motion-reduce:transition-none",
          isAtEnd && "ml-auto flex-row-reverse"
        )}
        onClick={onSort}
        type="button"
      >
        {label}
        <Icon
          aria-hidden="true"
          className={cn("size-3", !isSorted && "opacity-60")}
        />
      </button>
    </TableHead>
  )
}
