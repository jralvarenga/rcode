import type { ReactNode } from "react"

interface Props {
  /** Says what the rows are to a screen reader. */
  label: string
  children: ReactNode
}

/**
 * A group of rows in the workspace details. Its line goes past the card's
 * `p-1.5` to both edges, and it's gone when no row has anything to show.
 */
export function WorkspaceSection({ label, children }: Props) {
  return (
    <section
      aria-label={label}
      className="-mx-1.5 mt-1.5 flex flex-col border-t px-1.5 pt-1.5 empty:hidden"
    >
      {children}
    </section>
  )
}
