import { cn } from "@repo/ui/lib/utils"
import { type RefObject, useLayoutEffect, useRef, useState } from "react"

import { PagePrompt } from "@/components/browser/page-prompt"
import { PageSurface } from "@/components/browser/page-surface"
import { PickOverlay } from "@/components/browser/pick-overlay"
import { setRoom } from "@/lib/browser/engine"
import type { BrowserTab } from "@/lib/browser/store"
import { fitPage, pageSize, type Size } from "@/lib/browser/viewport"
import { showError } from "@/lib/errors"

/** Waits for a resize to settle, so the page isn't laid out on every pixel. */
const SETTLE_MS = 100

interface Props {
  tab: BrowserTab
  isPicking: boolean
  onPicked: () => void
  onFocusAddress: () => void
  screen: RefObject<HTMLTextAreaElement | null>
}

/** The page of a tab, to use with the mouse and the keyboard. */
export function BrowserScreen({
  tab,
  isPicking,
  onPicked,
  onFocusAddress,
  screen,
}: Props) {
  const { id, page, viewport } = tab
  const stage = useRef<HTMLDivElement>(null)
  const [room, setStage] = useState<Size>()

  useLayoutEffect(() => {
    const node = stage.current
    if (!node) return
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = node
      if (width > 0 && height > 0) setStage({ width, height })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const width = room?.width
  const height = room?.height
  useLayoutEffect(() => {
    if (!width || !height) return
    const timer = setTimeout(() => {
      setRoom(id, { width, height }).catch((error: unknown) =>
        showError(error, "Couldn’t resize the page")
      )
    }, SETTLE_MS)
    return () => clearTimeout(timer)
  }, [id, width, height])

  const size = tab.size ?? pageSize(viewport, room)
  const box = room && fitPage(size, room)
  const scale = box?.scale ?? 1

  return (
    <div
      className={cn(
        "relative grid min-h-0 flex-1 place-items-center overflow-hidden",
        viewport.mode === "fill" ? "bg-background" : "bg-muted/40"
      )}
      ref={stage}
    >
      {box && (
        <div
          className={cn(
            "relative overflow-hidden bg-background",
            viewport.mode !== "fill" && "ring-1 ring-border"
          )}
          style={{ width: box.width, height: box.height }}
        >
          <PageSurface
            keys={screen}
            onFocusAddress={onFocusAddress}
            scale={scale}
            tab={tab}
          >
            {isPicking && page && (
              <PickOverlay
                onDone={onPicked}
                scale={scale}
                size={size}
                tab={tab}
              />
            )}
          </PageSurface>
        </div>
      )}
      {page && (page.dialog || page.chooser) && (
        <PagePrompt chooser={page.chooser} dialog={page.dialog} tab={tab} />
      )}
    </div>
  )
}
