import { type ComponentProps, useContext } from "react"
import type { ExtraProps } from "streamdown"

import { ChatVideo } from "@/components/chat/reply/chat-video"
import { MarkdownLink } from "@/components/chat/reply/markdown-link"
import { RemotePicture } from "@/components/pictures/remote-picture"
import { PicturePageContext } from "@/contexts/pictures/picture-page-context"
import { isLocalVideo } from "@/lib/chat/media"
import { readPixels } from "@/lib/pictures/size"
import { resolveDocumentLink } from "@/lib/pull-requests/references"

/**
 * Shows an image as a link. Loading it by itself would let a page an agent
 * read send data out through the image's address. A video saved on this
 * computer plays, since reading it sends nothing anywhere. On the page of an
 * issue or a pull request its host reads the picture, so it shows.
 */
export function MarkdownImage({
  src,
  alt,
  width,
  height,
}: ComponentProps<"img"> & ExtraProps) {
  const page = useContext(PicturePageContext)
  if (typeof src !== "string") return null
  if (!page && isLocalVideo(src)) return <ChatVideo alt={alt} src={src} />
  const link = <MarkdownLink href={src}>{alt || "Image"}</MarkdownLink>
  const address = page && resolveDocumentLink(src, page)
  if (!address) return link
  return (
    <RemotePicture
      alt={alt ?? ""}
      asked={{ width: readPixels(width), height: readPixels(height) }}
      fallback={link}
      page={page}
      src={address}
    />
  )
}
