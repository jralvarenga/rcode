import { useCallback, useEffect, useRef, useState } from "react"

import { useThemeColors } from "@/hooks/appearance/use-theme-colors"
import { useResolvedTheme } from "@/hooks/use-resolved-theme"
import { readTheme, toDocument } from "@/lib/pages/document"
import { fitHeight, readMessage } from "@/lib/pages/messages"
import type { HtmlPart } from "@/models/chat"

export function ReplyHtml({ part }: { part: HtmlPart }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const theme = useResolvedTheme()
  const colors = useThemeColors()
  const [height, setHeight] = useState(() => fitHeight(part.height))
  const [srcDoc] = useState(() => toDocument(part.html))

  // biome-ignore lint/correctness/useExhaustiveDependencies: a color theme changes the tokens it reads
  const syncTheme = useCallback(() => {
    frame.current?.contentWindow?.postMessage(
      { from: "rcode", type: "theme", css: readTheme(theme) },
      "*"
    )
  }, [theme, colors])

  useEffect(() => {
    const onMessage = ({ source, origin, data }: MessageEvent) => {
      if (origin !== "null" || source !== frame.current?.contentWindow) return
      const message = readMessage(data)
      if (message?.type === "size") setHeight(fitHeight(message.height))
    }
    window.addEventListener("message", onMessage)
    return () => window.removeEventListener("message", onMessage)
  }, [])

  useEffect(() => {
    syncTheme()
  }, [syncTheme])

  return (
    <iframe
      className="block w-full rounded-lg border bg-background"
      onLoad={syncTheme}
      ref={frame}
      referrerPolicy="no-referrer"
      sandbox="allow-scripts"
      srcDoc={srcDoc}
      style={{ height: height + 2 }}
      title={part.title}
    />
  )
}
