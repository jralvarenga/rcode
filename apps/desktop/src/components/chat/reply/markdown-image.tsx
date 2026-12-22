import type { ComponentProps } from "react"
import type { ExtraProps } from "streamdown"

import { MarkdownLink } from "@/components/chat/reply/markdown-link"

/**
 * Shows an image as a link. Loading it by itself would let a page an agent
 * read send data out through the image's address.
 */
export function MarkdownImage({
  src,
  alt,
}: ComponentProps<"img"> & ExtraProps) {
  if (typeof src !== "string") return null
  return <MarkdownLink href={src}>{alt || "Image"}</MarkdownLink>
}
