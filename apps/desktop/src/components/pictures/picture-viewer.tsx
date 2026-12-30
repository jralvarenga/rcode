import { Button } from "@repo/ui/components/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@repo/ui/components/dialog"
import { cn } from "@repo/ui/lib/utils"
import { ArrowUpRight, X, ZoomIn, ZoomOut } from "lucide-react"
import { type KeyboardEvent, useEffect, useRef, useState } from "react"

import { openLink } from "@/lib/external"
import {
  closeViewer,
  showPicture,
  usePictureViewer,
  type ViewedPicture,
} from "@/lib/pictures/viewer"

/** Every picture of a page over the window, one at a time. */
export function PictureViewer() {
  const { pictures, index, isOpen } = usePictureViewer()
  const picture = pictures[index]

  function handleKey(event: KeyboardEvent): void {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (!step) return
    event.preventDefault()
    showPicture(index + step)
  }

  return (
    <Dialog onOpenChange={(open) => !open && closeViewer()} open={isOpen}>
      <DialogContent
        className="flex h-dvh w-screen max-w-none flex-col gap-0 rounded-none bg-background/90 p-0 ring-0 backdrop-blur-xl motion-reduce:animate-none! sm:max-w-none"
        onKeyDown={handleKey}
        showCloseButton={false}
      >
        {picture && (
          <Viewed key={`${index}:${picture.url}`} picture={picture} />
        )}
        {pictures.length > 1 && <Film index={index} pictures={pictures} />}
      </DialogContent>
    </Dialog>
  )
}

interface ViewedProps {
  picture: ViewedPicture
}

function Viewed({ picture: { url, alt, href } }: ViewedProps) {
  const image = useRef<HTMLImageElement>(null)
  const [isZoomed, setZoomed] = useState(false)
  const [canZoom, setCanZoom] = useState(false)

  /** One that shows whole at its own size has nothing to zoom into. */
  function measure(): void {
    const shown = image.current
    if (shown) setCanZoom(shown.naturalWidth > shown.clientWidth + 1)
  }

  return (
    <>
      <header className="flex h-13 shrink-0 items-center justify-end gap-1 px-3">
        {canZoom && (
          <Button
            aria-label={
              isZoomed ? "Fit it in the window" : "Show its real size"
            }
            onClick={() => setZoomed(!isZoomed)}
            size="icon-sm"
            title={isZoomed ? "Fit" : "Real size"}
            variant="ghost"
          >
            {isZoomed ? <ZoomOut /> : <ZoomIn />}
          </Button>
        )}
        <Button
          aria-label="Open in the browser"
          onClick={() => openLink(href)}
          size="icon-sm"
          title="Open in the browser"
          variant="ghost"
        >
          <ArrowUpRight />
        </Button>
        <DialogClose
          render={
            <Button
              aria-label="Close"
              autoFocus
              size="icon-sm"
              title="Close (Esc)"
              variant="ghost"
            />
          }
        >
          <X />
        </DialogClose>
      </header>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Escape and the button close it too */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: Escape and the button close it too */}
      <div
        className="flex min-h-0 flex-1 scroll-fade overflow-auto px-6 pb-2"
        onClick={(event) => {
          if (event.target === event.currentTarget) closeViewer()
        }}
      >
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: the button above does the same */}
        <img
          alt={alt}
          className={cn(
            "m-auto rounded-lg ring-1 ring-foreground/10",
            isZoomed ? "max-w-none" : "max-h-full max-w-full object-contain",
            canZoom && (isZoomed ? "cursor-zoom-out" : "cursor-zoom-in")
          )}
          draggable={false}
          onClick={() => canZoom && setZoomed(!isZoomed)}
          onLoad={measure}
          ref={image}
          src={url}
        />
      </div>
      <DialogTitle className="h-10 shrink-0 truncate px-6 text-center text-sm leading-10 font-normal">
        {alt || "Picture"}
      </DialogTitle>
    </>
  )
}

interface FilmProps {
  pictures: ViewedPicture[]
  index: number
}

/** The pictures of the page in a row, to go straight to one. */
function Film({ pictures, index }: FilmProps) {
  const current = useRef<HTMLButtonElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: it moves to the one that shows now
  useEffect(() => {
    current.current?.scrollIntoView({ block: "nearest", inline: "center" })
  }, [index])
  return (
    <div className="shrink-0 pb-4">
      <div className="mx-auto no-scrollbar flex w-fit max-w-full gap-2 overflow-x-auto scroll-fade-x px-4 py-1">
        {pictures.map(({ url, alt }, at) => (
          <button
            aria-current={at === index}
            aria-label={alt || `Picture ${at + 1}`}
            className={cn(
              "h-12 w-16 shrink-0 overflow-hidden rounded-md bg-muted opacity-60 ring-1 ring-foreground/10 transition-opacity duration-150 outline-none hover:opacity-100 focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transition-none",
              at === index && "opacity-100 ring-2 ring-foreground/70"
            )}
            // biome-ignore lint/suspicious/noArrayIndexKey: a page can have the same picture twice
            key={`${at}:${url}`}
            onClick={() => showPicture(at)}
            ref={at === index ? current : undefined}
            type="button"
          >
            <img
              alt=""
              className="size-full object-cover"
              draggable={false}
              src={url}
            />
          </button>
        ))}
      </div>
    </div>
  )
}
