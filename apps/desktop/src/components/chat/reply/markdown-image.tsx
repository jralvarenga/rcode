import type { ComponentProps } from "react"
import type { ExtraProps } from "streamdown"

import { ChatVideo } from "@/components/chat/reply/chat-video"
import { MarkdownLink } from "@/components/chat/reply/markdown-link"
import { isLocalVideo } from "@/lib/chat/media"

/**
 * Shows an image as a link. Loading it by itself would let a page an agent
 * read send data out through the image's address. A video saved on this
 * computer plays, since reading it sends nothing anywhere.
 */
export function MarkdownImage({
  src,
  alt,
}: ComponentProps<"img"> & ExtraProps) {
  if (typeof src !== "string") return null
  if (isLocalVideo(src)) return <ChatVideo alt={alt} src={src} />
  return <MarkdownLink href={src}>{alt || "Image"}</MarkdownLink>
}
