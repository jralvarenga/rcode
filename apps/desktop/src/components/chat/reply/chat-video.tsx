import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@repo/ui/components/dialog"
import { Skeleton } from "@repo/ui/components/skeleton"
import { cn } from "@repo/ui/lib/utils"
import { Play, X } from "lucide-react"
import { useReducedMotion } from "motion/react"
import { type SyntheticEvent, useRef, useState } from "react"

import { MarkdownLink } from "@/components/chat/reply/markdown-link"
import { useVideoFile } from "@/hooks/chat/use-video-file"
import { fileName, formatClock } from "@/lib/chat/media"

/** The tallest a preview gets, so a portrait video stays narrow. */
const PREVIEW_HEIGHT = 320

interface Props {
  src: string
  alt?: string
}

/**
 * A video an agent saved on this computer. The preview plays silently while
 * it's pointed at, and a click opens it in a dialog with sound and controls.
 * One that can't be found stays a link to its file.
 */
export function ChatVideo({ src, alt }: Props) {
  const { data: url, isError, fetchStatus } = useVideoFile(src)
  const [isOpen, setOpen] = useState(false)
  const [shape, setShape] = useState<{ ratio: number; seconds: number }>()
  const [isBroken, setBroken] = useState(false)
  const preview = useRef<HTMLVideoElement>(null)
  const isReduced = useReducedMotion() ?? false
  const name = alt?.trim() || fileName(src)

  if (isError || isBroken || (!url && fetchStatus === "idle")) {
    return <MarkdownLink href={src}>{name}</MarkdownLink>
  }

  const measure = ({
    currentTarget: video,
  }: SyntheticEvent<HTMLVideoElement>) =>
    setShape({
      ratio: video.videoWidth / video.videoHeight || 16 / 9,
      seconds: video.duration,
    })
  const ratio = shape?.ratio ?? 16 / 9
  const clock = shape ? formatClock(shape.seconds) : ""
  const play = () => {
    if (isReduced || isOpen) return
    preview.current?.play().catch(() => undefined)
  }
  const rewind = () => {
    const video = preview.current
    if (!video) return
    video.pause()
    video.currentTime = 0
  }

  return (
    <Dialog
      onOpenChange={(open) => {
        rewind()
        setOpen(open)
      }}
      open={isOpen}
    >
      <DialogTrigger
        aria-label={`Play ${name}${clock ? `, ${clock}` : ""}`}
        onBlur={rewind}
        onFocus={play}
        onPointerEnter={play}
        onPointerLeave={rewind}
        render={<button type="button" />}
        className="group/video relative my-1 block max-w-full cursor-pointer overflow-hidden rounded-xl bg-muted ring-1 ring-foreground/10 transition-shadow duration-200 ease-panel outline-none hover:ring-foreground/20 focus-visible:ring-3 focus-visible:ring-ring/50"
        style={{
          aspectRatio: ratio,
          width: `min(100%, ${Math.round(PREVIEW_HEIGHT * ratio)}px)`,
        }}
      >
        {url && (
          <video
            className="absolute inset-0 size-full object-cover transition-[scale] duration-500 ease-panel group-hover/video:scale-[1.02] motion-reduce:transition-none"
            loop
            muted
            onError={() => setBroken(true)}
            onLoadedMetadata={measure}
            playsInline
            preload="metadata"
            ref={preview}
            src={`${url}#t=0.001`}
            tabIndex={-1}
          />
        )}
        {!shape && <Skeleton className="absolute inset-0 rounded-none" />}
        <span className="absolute inset-x-0 bottom-0 h-20 bg-linear-to-t from-background/85 via-background/40 to-transparent opacity-90 transition-opacity duration-300 group-hover/video:opacity-60" />
        <span className="absolute inset-0 flex items-center justify-center">
          <span className="flex size-12 items-center justify-center rounded-full bg-background/60 text-foreground shadow-sm ring-1 ring-foreground/10 backdrop-blur-md transition-[scale,background-color,opacity] duration-300 ease-panel group-hover/video:scale-90 group-hover/video:bg-background/40 group-hover/video:opacity-0 group-focus-visible/video:opacity-100 motion-reduce:transition-none">
            <Play
              aria-hidden="true"
              className="ml-0.5 size-5 fill-current stroke-[1.5]"
            />
          </span>
        </span>
        <span className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 px-3 pb-2.5 text-left">
          <span className="min-w-0 truncate text-sm font-medium text-foreground">
            {name}
          </span>
          {clock && (
            <span className="shrink-0 rounded-md bg-background/60 px-1.5 py-0.5 font-mono text-xs text-foreground tabular-nums backdrop-blur-md">
              {clock}
            </span>
          )}
        </span>
      </DialogTrigger>
      <DialogContent
        className={cn(
          "group/player block w-auto max-w-[calc(100vw-4rem)] overflow-hidden rounded-xl bg-transparent p-0 ring-0 sm:max-w-[calc(100vw-4rem)]",
          "motion-reduce:animate-none!"
        )}
        showCloseButton={false}
      >
        <DialogTitle className="sr-only">{name}</DialogTitle>
        {clock && (
          <DialogDescription className="sr-only">
            {clock} long
          </DialogDescription>
        )}
        {isOpen && url && (
          // biome-ignore lint/a11y/useMediaCaption: agents' recordings have no captions
          <video
            autoPlay
            className="block max-w-none bg-muted object-contain"
            controls
            // It can open before the preview knew the video's shape.
            onLoadedMetadata={measure}
            playsInline
            src={url}
            // As big as the window allows, whichever side reaches it first.
            style={{
              aspectRatio: ratio,
              width: `min(calc(100vw - 4rem), calc((100svh - 4rem) * ${ratio}))`,
            }}
          />
        )}
        <DialogClose
          render={
            <Button
              className="absolute top-3 right-3 rounded-full bg-background/60 text-foreground opacity-0 backdrop-blur-md transition-opacity duration-200 group-hover/player:opacity-100 hover:bg-background/80 focus-visible:opacity-100 motion-reduce:transition-none"
              size="icon-sm"
              variant="ghost"
            />
          }
        >
          <X aria-hidden="true" />
          <span className="sr-only">Close</span>
        </DialogClose>
      </DialogContent>
    </Dialog>
  )
}
