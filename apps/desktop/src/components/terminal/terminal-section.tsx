import { AppMark } from "@/components/terminal/app-mark"
import { TerminalRow } from "@/components/terminal/terminal-row"
import type { TerminalSection as Section } from "@/lib/terminal/describe"

/** The terminals open in one place: rcode, its agents or another app. */
export function TerminalSection({ section }: { section: Section }) {
  const { key, title, kind, appPath, terminals } = section
  return (
    <section aria-labelledby={`terminals-${key}`}>
      <h2
        className="mb-2.5 flex h-6 items-center gap-2 px-1 text-sm font-medium"
        id={`terminals-${key}`}
      >
        <AppMark appPath={appPath} kind={kind} />
        {title}
        <span className="font-mono text-xs font-normal text-muted-foreground tabular-nums">
          {terminals.length}
        </span>
      </h2>
      <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border bg-card dark:bg-card/60">
        {terminals.map((terminal) => (
          <TerminalRow key={terminal.id} terminal={terminal} />
        ))}
      </ul>
    </section>
  )
}
