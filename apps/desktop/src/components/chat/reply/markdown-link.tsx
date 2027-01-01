import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@repo/ui/components/hover-card"
import { type ComponentProps, type MouseEvent, useContext } from "react"
import type { ExtraProps } from "streamdown"

import { FileLink } from "@/components/chat/reply/file-link"
import { WebLinkIcon } from "@/components/chat/reply/web-link-icon"
import { MarkdownBaseUrlContext } from "@/contexts/chat/markdown-base-url-context"
import { WithoutWorkspace } from "@/contexts/chat/workspace-context"
import {
  PictureLinkContext,
  PicturePageContext,
} from "@/contexts/pictures/picture-page-context"
import { hasImage, type MarkdownNode, textOf } from "@/lib/chat/markdown-node"
import { parseFileLink } from "@/lib/chat/sources"
import { describeWebLink } from "@/lib/chat/web-links"
import { openLink } from "@/lib/external"
import { resolveDocumentLink } from "@/lib/pull-requests/references"

interface Props extends ComponentProps<"a">, ExtraProps {}

/** Opens web links in the browser and turns links to files into references. */
export function MarkdownLink({ node, href: source, children }: Props) {
  const base = useContext(MarkdownBaseUrlContext)
  const page = useContext(PicturePageContext)
  const href = base && source ? resolveDocumentLink(source, base) : source
  const file = !base && href && parseFileLink(href)
  if (file) return <FileLink line={file.line} path={file.path} />
  if (!href || !/^(?:https?|mailto):/i.test(href)) {
    return <span className="font-medium">{children}</span>
  }
  if (page && hasImage(node as MarkdownNode | undefined)) {
    return (
      <a
        className="rounded-xs outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        href={href}
        onClick={(event: MouseEvent) => {
          event.preventDefault()
          openLink(href)
        }}
        title={href}
      >
        <PictureLinkContext.Provider value={true}>
          {children}
        </PictureLinkContext.Provider>
      </a>
    )
  }
  const text = (
    textOf(node as MarkdownNode | undefined) ||
    (typeof children === "string" ? children : "")
  ).trim()
  const web = describeWebLink(href, text)
  const label = web?.label
  const anchor = (
    <a
      className="rounded-xs text-link underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 **:data-sd-animate:[text-decoration:inherit]"
      href={href}
      onClick={(event: MouseEvent) => {
        event.preventDefault()
        openLink(href)
      }}
    >
      <WebLinkIcon
        className="inline-block size-[0.95em] align-[-0.125em]"
        favicon={web?.favicon}
        host={web?.host}
        mail={/^mailto:/i.test(href)}
      />
      {"\u00a0"}
      {label ?? <WithoutWorkspace>{children}</WithoutWorkspace>}
    </a>
  )

  if (!web) return anchor
  return (
    <HoverCard closeDelay={100} delay={400}>
      <HoverCardTrigger render={anchor} />
      <HoverCardContent
        align="start"
        // A paragraph can't hold it.
        container={document.body}
        className="flex w-72 flex-col gap-1"
        side="top"
      >
        <span className="font-medium wrap-anywhere">
          {label ?? (text || web.site)}
        </span>
        <span className="text-xs wrap-anywhere text-muted-foreground">
          {href}
        </span>
      </HoverCardContent>
    </HoverCard>
  )
}
