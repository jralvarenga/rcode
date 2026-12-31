import { cn } from "@repo/ui/lib/utils"
import { useEffect, useMemo, useSyncExternalStore } from "react"
import type { ExtraProps } from "streamdown"

import { useIsNew } from "@/contexts/chat/arrival-context"
import { showError } from "@/lib/errors"
import { lazyValue } from "@/lib/lazy-part"

/** KaTeX is big, so it loads with the first formula. */
const math = lazyValue(() =>
  import("@/lib/chat/katex").then(({ renderMath }) => renderMath)
)

type Props = Record<string, unknown> & ExtraProps

/**
 * Draws a formula. One that LaTeX can't read shows as it was written, and so
 * does the first one while KaTeX loads.
 */
export function MarkdownMath({ children, display }: Props) {
  const isNew = useIsNew()
  const isBlock = display === "block"
  const formula = String(children ?? "").trim()
  const renderMath = useSyncExternalStore(math.subscribe, math.read)
  const html = useMemo(
    () => renderMath?.(formula, isBlock),
    [renderMath, formula, isBlock]
  )

  useEffect(() => {
    if (renderMath) return
    math
      .preload()
      .catch((error: unknown) =>
        showError(error, "Couldn’t draw formulas", { id: "math" })
      )
  }, [renderMath])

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
        isNew && "animate-appear motion-reduce:animate-none"
      )}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: KaTeX escapes its input
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
