import {
  CodeBlock,
  CodeBlockContent,
  CodeBlockHeader,
  CodeBlockLine,
  CodeBlockTitle,
} from "@repo/ui/components/code-block"
import { cn } from "@repo/ui/lib/utils"

import { LineCount } from "@/components/chat/reply/line-count"
import { relativePath } from "@/lib/chat/workspaces"
import type { FileDiff } from "@/models/agents/session"

const variants = { "+": "added", "-": "removed" } as const

interface Props {
  diff: FileDiff
  folder: string | undefined
  className?: string
}

/** The lines an agent changed in one file. */
export function DiffView({ diff, folder, className }: Props) {
  const shown = diff.lines.filter((line) => /^[+-]/.test(line)).length
  const hidden = diff.added + diff.removed - shown
  return (
    <CodeBlock size="sm">
      <CodeBlockHeader>
        <CodeBlockTitle className="font-normal" title={diff.path}>
          {relativePath(diff.path, folder)}
        </CodeBlockTitle>
        <LineCount
          added={diff.added}
          className="ms-auto"
          removed={diff.removed}
        />
      </CodeBlockHeader>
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
              variant={
                sign === "+" || sign === "-" ? variants[sign] : "default"
              }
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
    </CodeBlock>
  )
}
