import { CodeBlockContent, CodeBlockLine } from "@repo/ui/components/code-block"
import { cn } from "@repo/ui/lib/utils"
import { useMemo } from "react"

import { useHighlightedCode } from "@/hooks/use-highlighted-code"
import { countHidden, isMixed, numberLines } from "@/lib/chat/changes"
import type { FileDiff } from "@/models/agents/session"

const signs = { "+": "+", "-": "−" } as const

interface Props {
  diff: FileDiff
  /** Shows only this many lines. */
  limit?: number
  className?: string
}

/**
 * The changed lines of a diff, for inside a `CodeBlock`. A file that is all new
 * or all gone reads as plain code, since marking every line says nothing.
 */
export function DiffLines({ diff, limit, className }: Props) {
  const lines = useMemo(() => numberLines(diff), [diff])
  const code = useMemo(
    () => lines.map(({ sign, text }) => (sign === "@" ? "" : text)).join("\n"),
    [lines]
  )
  const extension = /\.([^./\\]+)$/.exec(diff.path)?.[1] ?? ""
  const highlighted = useHighlightedCode(code, extension)
  const hidden = countHidden(diff)
  const hasSigns = isMixed(diff)
  const last = lines.findLast(({ number }) => number)?.number
  const gutter = { width: `${String(last ?? "").length}ch` }

  return (
    <CodeBlockContent
      className={cn("max-h-72 scroll-fade scrollbar-none py-2!", className)}
      wrap
    >
      {lines.slice(0, limit).map(({ sign, number }, index) => {
        if (sign === "@") {
          return (
            <span
              className="-mx-3 my-1.5 block border-t border-dashed"
              // biome-ignore lint/suspicious/noArrayIndexKey: a line is its number
              key={index}
            />
          )
        }
        const isAdded = hasSigns && sign === "+"
        const isRemoved = hasSigns && sign === "-"
        return (
          <CodeBlockLine
            className={cn(
              isAdded && "bg-success/10",
              isRemoved && "bg-destructive/10"
            )}
            // biome-ignore lint/suspicious/noArrayIndexKey: a line is its number
            key={index}
          >
            <span className="flex">
              {last && (
                <span
                  aria-hidden="true"
                  className="mr-3 shrink-0 text-right text-muted-foreground/60 tabular-nums select-none"
                  style={gutter}
                >
                  {number}
                </span>
              )}
              {hasSigns && (
                <span
                  className={cn(
                    "w-[2ch] shrink-0 select-none",
                    isAdded && "text-success",
                    isRemoved && "text-destructive"
                  )}
                >
                  {sign !== " " && signs[sign]}
                </span>
              )}
              <span
                className={cn(
                  "min-w-0 flex-1",
                  hasSigns && sign === " " && "opacity-60"
                )}
              >
                {highlighted[index] || "\n"}
              </span>
            </span>
          </CodeBlockLine>
        )
      })}
      {hidden > 0 && (limit === undefined || limit >= lines.length) && (
        <CodeBlockLine className="text-muted-foreground">
          {hidden} more changed {hidden === 1 ? "line" : "lines"}
        </CodeBlockLine>
      )}
    </CodeBlockContent>
  )
}
