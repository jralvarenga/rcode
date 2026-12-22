import "streamdown/styles.css"

import { cn } from "@repo/ui/lib/utils"
import { memo, useMemo } from "react"
import { Streamdown, type StreamdownProps } from "streamdown"

import { MarkdownCode } from "@/components/chat/reply/markdown-code"
import { MarkdownImage } from "@/components/chat/reply/markdown-image"
import { MarkdownLink } from "@/components/chat/reply/markdown-link"
import { MarkdownMath } from "@/components/chat/reply/markdown-math"
import { MarkdownTable } from "@/components/chat/reply/markdown-table"
import { MarkdownWord } from "@/components/chat/reply/markdown-word"
import { prepareMath } from "@/lib/chat/math"
import { mathPlugin } from "@/lib/chat/math-plugin"

const components: StreamdownProps["components"] = {
  a: MarkdownLink,
  code: MarkdownCode,
  img: MarkdownImage,
  math: MarkdownMath,
  span: MarkdownWord,
  table: MarkdownTable,
}
const animation = {
  animation: "blurInUp",
  duration: 400,
  easing: "ease-in-out",
  stagger: 30,
  maxBacklogMs: 150,
} as const
const plugins = { math: mathPlugin }
const linkSafety = { enabled: false }

interface Props {
  text: string
  /** Animates new words in, and keeps unfinished Markdown readable. */
  isStreaming: boolean
  /** Makes it smaller and dimmer, for thoughts. */
  quiet?: boolean
}

/** Renders what an agent writes. */
export const Markdown = memo(function Markdown({
  text,
  isStreaming,
  quiet = false,
}: Props) {
  const markdown = useMemo(
    // The parser blocks `file://` links, but not the plain paths they hold.
    () => prepareMath(text.replaceAll("](file:///", "](/"), isStreaming),
    [text, isStreaming]
  )
  return (
    <Streamdown
      animated={animation}
      className={cn(
        "space-y-3 wrap-break-word [&_h1]:text-xl [&_h1]:font-medium [&_h2]:text-lg [&_h2]:font-medium [&_h3]:text-base [&_h3]:font-medium [&_h4]:font-medium",
        quiet
          ? "text-sm leading-6 text-muted-foreground"
          : "text-base leading-7"
      )}
      components={components}
      controls={false}
      isAnimating={isStreaming}
      linkSafety={linkSafety}
      plugins={plugins}
    >
      {markdown}
    </Streamdown>
  )
})
