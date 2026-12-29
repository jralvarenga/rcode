import "streamdown/styles.css"

import { type ComponentProps, memo } from "react"
import { type ExtraProps, Streamdown, type StreamdownProps } from "streamdown"

/** A link opens in a new tab and says nothing of this page. */
function GuestLink({ href, children }: ComponentProps<"a"> & ExtraProps) {
  const isWeb = href?.startsWith("https://") || href?.startsWith("http://")
  if (!isWeb) return <span className="text-link">{children}</span>
  return (
    <a
      className="text-link underline-offset-2 hover:underline"
      href={href}
      rel="noopener noreferrer"
      target="_blank"
    >
      {children}
    </a>
  )
}

/** An image is only named: the page loads nothing from elsewhere. */
function GuestImage({ alt, src }: ComponentProps<"img"> & ExtraProps) {
  return (
    <span className="text-muted-foreground">
      [Image{alt ? `: ${alt}` : ""}
      {typeof src === "string" && src ? ` · ${src}` : ""}]
    </span>
  )
}

const components: StreamdownProps["components"] = {
  a: GuestLink,
  img: GuestImage,
}
const headings =
  "[&_h1]:text-xl [&_h1]:font-medium [&_h2]:text-lg [&_h2]:font-medium [&_h3]:text-base [&_h3]:font-medium"

interface Props {
  text: string
  isQuiet?: boolean
}

/** What an agent wrote, as Markdown. */
export const GuestMarkdown = memo(function GuestMarkdown({
  text,
  isQuiet = false,
}: Props) {
  return (
    <Streamdown
      animated={false}
      className={
        isQuiet
          ? "space-y-3 text-sm leading-6 wrap-break-word text-muted-foreground"
          : `space-y-3 text-sm leading-relaxed wrap-break-word ${headings}`
      }
      components={components}
      controls={false}
      linkSafety={{ enabled: false }}
    >
      {text}
    </Streamdown>
  )
})
