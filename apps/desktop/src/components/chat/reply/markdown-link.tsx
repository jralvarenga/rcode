import { type ComponentProps, useState } from "react"
import type { ExtraProps } from "streamdown"

import { openExternal } from "@/lib/external"

/** Opens web links in the browser, since the window can't leave the app. */
export function MarkdownLink({
  node: _node,
  href,
  children,
}: ComponentProps<"a"> & ExtraProps) {
  const [hasFailed, setHasFailed] = useState(false)

  if (!href || !/^(?:https?|mailto):/i.test(href)) {
    return <span className="font-medium">{children}</span>
  }
  const link = (
    <a
      className="rounded-xs font-medium underline decoration-foreground/30 underline-offset-4 transition-colors outline-none hover:decoration-foreground focus-visible:ring-3 focus-visible:ring-ring/50 **:data-sd-animate:[text-decoration:inherit]"
      href={href}
      onClick={(event) => {
        event.preventDefault()
        openExternal(href).then(
          () => setHasFailed(false),
          () => setHasFailed(true)
        )
      }}
      title={href}
    >
      {children}
    </a>
  )
  if (!hasFailed) return link
  return (
    <>
      {link}{" "}
      <span role="alert" className="text-sm text-destructive">
        (couldn’t open the browser)
      </span>
    </>
  )
}
