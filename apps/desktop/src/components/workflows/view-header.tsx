import type { ReactNode } from "react"

interface Props {
  /** Over the title. */
  above?: ReactNode
  title: string
  /** Short facts under the title, some of which can be missing. */
  facts: ReactNode[]
  children: ReactNode
}

/** The top of a run or a workflow, with its actions at the end. */
export function ViewHeader({ above, title, facts, children }: Props) {
  return (
    <header className="flex items-start gap-2">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {above}
        <h1 className="text-xl leading-8 font-medium text-balance wrap-anywhere">
          {title}
        </h1>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
          {facts.map(
            (fact, index) =>
              // biome-ignore lint/suspicious/noArrayIndexKey: they never move
              fact && <span key={index}>{fact}</span>
          )}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">{children}</div>
    </header>
  )
}
