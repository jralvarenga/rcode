import { Button } from "@repo/ui/components/button"
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@repo/ui/components/hover-card"
import { useMutation } from "@tanstack/react-query"
import type { ComponentProps, MouseEvent } from "react"
import type { ExtraProps } from "streamdown"

import { FileLink } from "@/components/chat/reply/file-link"
import { isCitation, parseFileLink, siteName } from "@/lib/chat/sources"
import { openExternal } from "@/lib/external"

type Node = { type: string; value?: string; children?: Node[] }

/** Reads what a link says, however its words are wrapped to animate. */
function textOf(node: Node | undefined): string {
  return node?.value ?? node?.children?.map(textOf).join("") ?? ""
}

/**
 * Opens web links in the browser, since the window can't leave the app, and
 * turns links to files into references. One
 * that only points at a source, such as `[1]`, turns into the site's name.
 * Hovering any web link shows where it leads.
 */
export function MarkdownLink({
  node,
  href,
  children,
}: ComponentProps<"a"> & ExtraProps) {
  const opening = useMutation({ mutationFn: openExternal })

  const file = href && parseFileLink(href)
  if (file) return <FileLink line={file.line} path={file.path} />
  if (!href || !/^(?:https?|mailto):/i.test(href)) {
    return <span className="font-medium">{children}</span>
  }
  const link = {
    href,
    onClick: (event: MouseEvent) => {
      event.preventDefault()
      opening.mutate(href)
    },
  }
  const site = siteName(href)
  const text = textOf(node as Node | undefined).trim()
  const isMark = isCitation(text, href)
  const words = (
    <a
      className="rounded-xs font-medium underline decoration-foreground/30 underline-offset-4 transition-colors outline-none hover:decoration-foreground focus-visible:ring-3 focus-visible:ring-ring/50 **:data-sd-animate:[text-decoration:inherit]"
      {...link}
    >
      {children}
    </a>
  )

  return (
    <>
      {site ? (
        <HoverCard closeDelay={100} delay={isMark ? 10 : 400}>
          {isMark ? (
            <HoverCardTrigger
              render={
                <Button
                  className="mx-0.5 h-5 max-w-48 px-1.5 align-[0.1em] font-normal no-underline"
                  render={<a {...link} />}
                  size="xs"
                  variant="secondary"
                />
              }
            >
              <span className="truncate">{site}</span>
            </HoverCardTrigger>
          ) : (
            <HoverCardTrigger render={words} />
          )}
          <HoverCardContent
            align="start"
            // A paragraph can't hold it.
            container={document.body}
            className="flex w-72 flex-col gap-1"
            side="top"
          >
            <span className="font-medium">{isMark ? site : text || site}</span>
            <span className="line-clamp-3 text-xs wrap-anywhere text-muted-foreground">
              {href}
            </span>
          </HoverCardContent>
        </HoverCard>
      ) : (
        words
      )}
      {opening.error && opening.variables === href && (
        <span className="text-sm text-destructive" role="alert">
          {" "}
          (couldn’t open the browser)
        </span>
      )}
    </>
  )
}
