interface Props {
  command: string
  output: string[]
}

const VISIBLE_LINES = 6

/** A command as typed in a terminal, with the end of what it printed. */
export function CommandLog({ command, output }: Props) {
  return (
    <pre className="overflow-hidden rounded-lg bg-muted px-3 py-2.5 font-mono text-xs leading-5 wrap-anywhere whitespace-pre-wrap text-muted-foreground select-text">
      <span className="text-foreground">$ {command}</span>
      {output.length > 0
        ? `\n${output.slice(-VISIBLE_LINES).join("\n")}`
        : null}
    </pre>
  )
}
