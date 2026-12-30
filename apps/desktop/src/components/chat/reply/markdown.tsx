import "streamdown/styles.css"
import "@/components/chat/reply/markdown-document.css"

import { cn } from "@repo/ui/lib/utils"
import { memo, useMemo } from "react"
import { Streamdown, type StreamdownProps } from "streamdown"

import { MarkdownCode } from "@/components/chat/reply/markdown-code"
import { MarkdownImage } from "@/components/chat/reply/markdown-image"
import { MarkdownLink } from "@/components/chat/reply/markdown-link"
import { MarkdownMath } from "@/components/chat/reply/markdown-math"
import { MarkdownTable } from "@/components/chat/reply/markdown-table"
import { MarkdownWord } from "@/components/chat/reply/markdown-word"
import { MarkdownBaseUrlContext } from "@/contexts/chat/markdown-base-url-context"
import { PicturePageContext } from "@/contexts/pictures/picture-page-context"
import { prepareMath } from "@/lib/chat/math"
import { mathPlugin } from "@/lib/chat/math-plugin"
import { pictureSite } from "@/lib/pictures/sites"
import { linkReferences } from "@/lib/pull-requests/references"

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
const looks = {
  reply: "space-y-3 text-sm leading-relaxed",
  quiet: "space-y-3 text-sm leading-6 text-muted-foreground",
  document: "rcode-document",
}
const headings =
  "[&_h1]:text-xl [&_h1]:font-medium [&_h2]:text-lg [&_h2]:font-medium [&_h3]:text-base [&_h3]:font-medium [&_h4]:text-sm [&_h4]:font-medium"
const linkSafety = { enabled: false }

interface Props {
  text: string
  /** The page of a host that has this text, whose pictures show too. */
  baseUrl?: string
  /** Animates new words in, and keeps unfinished Markdown readable. */
  isStreaming: boolean
  /**
   * `quiet` is smaller and dimmer, for thoughts. `document` is compact, for
   * descriptions and comments from a code host.
   */
  look?: keyof typeof looks
}

/** Renders what an agent, or someone on a code host, writes. */
export const Markdown = memo(function Markdown({
  text,
  baseUrl,
  isStreaming,
  look = "reply",
}: Props) {
  const markdown = useMemo(() => {
    // The parser blocks `file://` links, but not the plain paths they hold.
    const local = text.replaceAll("](file:///", "](/")
    // A pull request's text links its host's references, like `!12`.
    const linked = baseUrl ? linkReferences(local, baseUrl) : local
    return prepareMath(linked, isStreaming)
  }, [text, baseUrl, isStreaming])
  const pictures = baseUrl && pictureSite(baseUrl) ? baseUrl : undefined
  return (
    <MarkdownBaseUrlContext.Provider value={baseUrl}>
      <PicturePageContext.Provider value={pictures}>
        <Streamdown
          animated={animation}
          className={cn(
            "wrap-break-word",
            look !== "document" && headings,
            looks[look]
          )}
          components={components}
          controls={false}
          isAnimating={isStreaming}
          linkSafety={linkSafety}
          plugins={plugins}
        >
          {markdown}
        </Streamdown>
      </PicturePageContext.Provider>
    </MarkdownBaseUrlContext.Provider>
  )
})
