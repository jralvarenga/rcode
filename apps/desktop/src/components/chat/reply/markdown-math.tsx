import "katex/dist/katex.min.css"
// Copies a selected formula as LaTeX, not as loose symbols.
import "katex/contrib/copy-tex"

import { cn } from "@repo/ui/lib/utils"
import katex from "katex"
import { useMemo } from "react"
import type { ExtraProps } from "streamdown"

import { useIsNew } from "@/contexts/chat/arrival-context"

type Props = Record<string, unknown> & ExtraProps

/** Draws a formula. One that LaTeX can't read shows as it was written. */
export function MarkdownMath({ children, display }: Props) {
  const isNew = useIsNew()
  const isBlock = display === "block"
  const formula = String(children ?? "").trim()
  const html = useMemo(() => {
    try {
      return katex.renderToString(formula, {
        displayMode: isBlock,
        // Agents are looser than LaTeX, for example with accented text.
        strict: "ignore",
        // Formulas can't add links, images or styles to the page.
        trust: false,
        maxSize: 20,
      })
    } catch {
      return undefined
    }
  }, [formula, isBlock])

  if (html === undefined) {
    return (
      <code className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[0.875em] whitespace-pre-wrap">
        {formula}
      </code>
    )
  }
  return (
    <span
      className={cn(
        isBlock
          ? "block overflow-x-auto overflow-y-hidden scroll-fade-x py-1 [&_.katex-display]:my-0"
          : "inline-block",
        isNew && "animate-text-in motion-reduce:animate-none"
      )}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: KaTeX escapes its input
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
