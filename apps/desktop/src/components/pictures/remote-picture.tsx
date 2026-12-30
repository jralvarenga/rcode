import { cn } from "@repo/ui/lib/utils"
import { useQuery } from "@tanstack/react-query"
import { type ReactNode, useContext, useRef } from "react"

import { PictureLinkContext } from "@/contexts/pictures/picture-page-context"
import { useNearView } from "@/hooks/pictures/use-near-view"
import { pictureOptions } from "@/lib/pictures/remote"
import { isInline, type PictureSize, shownSize } from "@/lib/pictures/size"
import { viewPicture } from "@/lib/pictures/viewer"

interface Props {
  page: string
  src: string
  alt: string
  /** The size its author gave it. */
  asked: Partial<PictureSize>
  /** What shows when it can't be read. */
  fallback: ReactNode
}

/**
 * A picture in what someone wrote on a host. It has its place before it's
 * read, fades in, and opens in the viewer. Badges stay in their line of text.
 */
export function RemotePicture({ page, src, alt, asked, fallback }: Props) {
  const box = useRef<HTMLSpanElement>(null)
  const isLink = useContext(PictureLinkContext)
  const isNear = useNearView(box)
  const { data, isError } = useQuery({
    ...pictureOptions(page, src),
    enabled: isNear,
  })
  if (isError) return fallback

  const size = shownSize(asked, data)
  // Most pictures that are links are badges.
  const isSmall = size ? isInline(size) : isLink
  const place = size
    ? { width: size.width, aspectRatio: `${size.width} / ${size.height}` }
    : undefined
  const image = data ? (
    <img
      alt={alt}
      className="block size-full motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in"
      draggable={false}
      src={data.url}
    />
  ) : (
    <span
      aria-label={alt || "Picture"}
      className="block size-full animate-pulse bg-muted motion-reduce:animate-none"
      role="img"
    />
  )
  if (isSmall) {
    return (
      <span
        className={cn(
          "inline-block max-w-full overflow-hidden rounded-xs align-middle",
          !size && "h-5 w-20"
        )}
        ref={box}
        style={place}
      >
        {image}
      </span>
    )
  }

  const frame = cn(
    // In a table they stay small enough to compare two side by side.
    "mt-0! mr-2 mb-2 inline-block max-w-full overflow-hidden rounded-lg align-top ring-1 ring-foreground/10 in-[td]:mr-0 in-[td]:max-w-64 in-[th]:mr-0 in-[th]:max-w-64",
    !size && "aspect-video w-md"
  )
  if (isLink || !data) {
    return (
      <span className={frame} ref={box} style={place}>
        {image}
      </span>
    )
  }
  return (
    <button
      aria-label={alt ? `Open the picture: ${alt}` : "Open the picture"}
      className={cn(
        frame,
        "cursor-zoom-in transition-shadow duration-150 outline-none hover:ring-foreground/25 focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transition-none"
      )}
      data-alt={alt}
      data-picture={src}
      onClick={(event) => viewPicture(event.currentTarget)}
      style={place}
      type="button"
    >
      {image}
    </button>
  )
}
