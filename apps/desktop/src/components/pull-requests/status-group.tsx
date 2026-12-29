interface Props {
  title: string
  /** A control or a count at the far end of the title. */
  action?: React.ReactNode
  /** Its place in the column, which comes in one by one. */
  index: number
  children?: React.ReactNode
}

/** A titled group of the column that says how something stands. */
export function StatusGroup({ title, action, index, children }: Props) {
  return (
    <section
      className="animate-appear motion-reduce:animate-none"
      style={{ ["--appear-delay" as string]: `${index * 40}ms` }}
    >
      <div className="flex h-7 items-center justify-between gap-2">
        <h3 className="text-muted-foreground">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  )
}
