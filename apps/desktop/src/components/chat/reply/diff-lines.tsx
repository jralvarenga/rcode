import { CodeBlockContent, CodeBlockLine } from "@repo/ui/components/code-block"
import { cn } from "@repo/ui/lib/utils"

import { countHidden } from "@/lib/chat/changes"
import type { FileDiff } from "@/models/agents/session"

const variants = { "+": "added", "-": "removed" } as const

interface Props {
  diff: FileDiff
  className?: string
}

/** The changed lines of a diff, for inside a `CodeBlock`. */
export function DiffLines({ diff, className }: Props) {
  const hidden = countHidden(diff)
  return (
    <CodeBlockContent className={cn("max-h-72 scroll-fade", className)} wrap>
      {diff.lines.map((line, index) => {
        const sign = line[0]
        if (line === "@@") {
          return (
            <CodeBlockLine
              className="text-muted-foreground select-none"
              // biome-ignore lint/suspicious/noArrayIndexKey: a line is its number
              key={index}
            >
              ⋯
            </CodeBlockLine>
          )
        }
        return (
          <CodeBlockLine
            className={cn(
              sign === "+" && "bg-success/10 after:text-success",
              sign === " " && "text-muted-foreground"
            )}
            // biome-ignore lint/suspicious/noArrayIndexKey: a line is its number
            key={index}
            variant={sign === "+" || sign === "-" ? variants[sign] : "default"}
          >
            {line.slice(1)}
          </CodeBlockLine>
        )
      })}
      {hidden > 0 && (
        <CodeBlockLine className="text-muted-foreground">
          {hidden} more changed {hidden === 1 ? "line" : "lines"}
        </CodeBlockLine>
      )}
    </CodeBlockContent>
  )
}
