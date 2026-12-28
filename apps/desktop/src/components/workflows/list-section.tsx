import type { ReactNode } from "react"

interface Props {
  title: string
  /** Its rows. Without any, the section isn't there. */
  children: ReactNode[]
}

/** Runs or workflows under a title. */
export function ListSection({ title, children }: Props) {
  if (!children.length) return null
  return (
    <section aria-label={title}>
      <h2 className="mb-2.5 flex h-6 items-center px-1 text-sm font-medium">
        {title}
      </h2>
      <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border bg-card dark:bg-card/60">
        {children}
      </ul>
    </section>
  )
}
