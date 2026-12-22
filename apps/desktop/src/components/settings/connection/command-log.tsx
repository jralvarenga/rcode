import { useLayoutEffect, useRef } from "react"

interface Props {
  command: string
  output: string[]
}

/** A command as typed in a terminal, following what it prints. */
export function CommandLog({ command, output }: Props) {
  const text = output.join("\n")
  const logRef = useRef<HTMLPreElement>(null)

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs for new output
  useLayoutEffect(() => {
    const log = logRef.current
    if (log) log.scrollTop = log.scrollHeight
  }, [text])

  return (
    <div className="overflow-hidden rounded-lg bg-muted">
      <pre
        ref={logRef}
        className="max-h-40 scroll-fade overflow-y-auto px-3 py-2.5 font-mono text-xs leading-5 wrap-anywhere whitespace-pre-wrap text-muted-foreground select-text"
      >
        <span className="text-foreground">$ {command}</span>
        {text ? `\n${text}` : null}
      </pre>
    </div>
  )
}
