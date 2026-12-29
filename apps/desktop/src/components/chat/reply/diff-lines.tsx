import { Button } from "@repo/ui/components/button"
import { CodeBlockContent, CodeBlockLine } from "@repo/ui/components/code-block"
import { cn } from "@repo/ui/lib/utils"
import { Plus } from "lucide-react"
import { Fragment, useMemo } from "react"

import {
  type DiffComments,
  useDiffComments,
} from "@/hooks/line-comments/use-diff-comments"

import { useHighlightedCode } from "@/hooks/use-highlighted-code"
import { countHidden, isMixed, numberLines } from "@/lib/chat/changes"
import type { FileDiff } from "@/models/agents/session"

const signs = { "+": "+", "-": "−" } as const

interface Props {
  diff: FileDiff
  /** Shows only this many lines. */
  limit?: number
  className?: string
  /** Where comments on its lines go. Without it they can only be read. */
  comments?: DiffComments
}

/**
 * The changed lines of a diff, for inside a `CodeBlock`. A file that is all new
 * or all gone reads as plain code, since marking every line says nothing.
 */
export function DiffLines({ diff, limit, className, comments }: Props) {
  const lines = useMemo(() => numberLines(diff), [diff])
  const code = useMemo(
    () => lines.map(({ sign, text }) => (sign === "@" ? "" : text)).join("\n"),
    [lines]
  )
  const extension = /\.([^./\\]+)$/.exec(diff.path)?.[1] ?? ""
  const highlighted = useHighlightedCode(code, extension)
  const writing = useDiffComments(comments, diff.path, lines)
  const hidden = countHidden(diff)
  const hasSigns = isMixed(diff)
  const last = lines.findLast(({ number }) => number)?.number
  const gutter = { width: `${String(last ?? "").length}ch` }

  return (
    <CodeBlockContent
      className={cn("max-h-72 scroll-fade scrollbar-none py-2!", className)}
      ref={writing.ref}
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
          // biome-ignore lint/suspicious/noArrayIndexKey: a line is its number
          <Fragment key={index}>
            <CodeBlockLine
              className={cn(
                "group/line",
                isAdded && "bg-success/10",
                isRemoved && "bg-destructive/10",
                writing.isPicked(index) && "bg-link/15"
              )}
              data-line-at={index}
            >
              <span className="flex">
                {comments && (
                  <Button
                    aria-label={`Comment on line ${number ?? index + 1}`}
                    className="absolute top-0.5 left-0.5 size-4 rounded-sm opacity-0 group-hover/line:opacity-100 focus-visible:opacity-100 disabled:hidden"
                    disabled={writing.isWriting}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter" && event.key !== " ") return
                      event.preventDefault()
                      writing.pickOne(index)
                    }}
                    onPointerDown={(event) => writing.start(event, index)}
                    size="icon-xs"
                  >
                    <Plus className="size-3" />
                  </Button>
                )}
                {last && (
                  <span
                    aria-hidden="true"
                    className={cn(
                      "mr-3 shrink-0 text-right text-muted-foreground/60 tabular-nums select-none",
                      comments && "ml-2 cursor-pointer"
                    )}
                    onPointerDown={
                      comments && ((event) => writing.start(event, index))
                    }
                    style={gutter}
                  >
                    {number}
                  </span>
                )}
                {hasSigns && (
                  <span
                    className={cn(
                      "w-[2ch] shrink-0 select-none",
                      comments && !last && "ml-2",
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
            {writing.under(index)}
          </Fragment>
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
