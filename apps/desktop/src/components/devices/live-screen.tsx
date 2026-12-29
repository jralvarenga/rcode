import { cn } from "@repo/ui/lib/utils"
import { type KeyboardEvent, type PointerEvent, useEffect, useRef } from "react"

import { useDeviceStream } from "@/hooks/devices/use-device-stream"
import { keyInput, type Point, pointOn } from "@/lib/devices/input"
import type { Platform } from "@/models/device"

/** How long the wheel rests before the finger it moves is lifted. */
const WHEEL_REST_MS = 120

interface Props {
  platform: Platform
  id: string
  name: string
  /** What to show when it can't be live. */
  onFail: () => void
  /** Hears the screen's own size, once it's known and when it changes. */
  onSize?: (size: { width: number; height: number }) => void
}

/** A device's screen as video, which takes touches, the wheel and keys. */
export function LiveScreen({ platform, id, name, onFail, onSize }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const { status, send } = useDeviceStream(canvas, platform, id)
  const finger = useRef<number | undefined>(undefined)

  useEffect(() => {
    if (status === "failed") onFail()
  }, [status, onFail])

  // The stream sizes the canvas to each frame, which turns with the device.
  const sizeListener = useRef(onSize)
  sizeListener.current = onSize
  useEffect(() => {
    const element = canvas.current
    if (!element) return
    const tell = () => {
      if (element.width > 0 && element.height > 0) {
        sizeListener.current?.({ width: element.width, height: element.height })
      }
    }
    const observer = new MutationObserver(tell)
    observer.observe(element, { attributeFilter: ["width", "height"] })
    return () => observer.disconnect()
  }, [])

  // React listens to the wheel passively, so the page would scroll as well.
  useEffect(() => {
    const element = canvas.current
    if (!element) return
    let at: Point | undefined
    let rest: ReturnType<typeof setTimeout> | undefined

    function lift() {
      clearTimeout(rest)
      if (at) send({ kind: "touch", phase: "end", ...at })
      at = undefined
    }

    function scroll(event: WheelEvent) {
      if (!element || event.ctrlKey || finger.current !== undefined) return
      event.preventDefault()
      const box = element.getBoundingClientRect()
      const start = pointOn(
        { x: event.clientX, y: event.clientY },
        box,
        element,
        false
      )
      if (!at) {
        if (!start) return
        at = start
        send({ kind: "touch", phase: "begin", ...at })
      }
      const next = {
        x: at.x - event.deltaX / box.width,
        y: at.y - event.deltaY / box.height,
      }
      // A finger at the edge can't go further, so it starts over.
      if (Math.min(next.x, next.y) < 0.02 || Math.max(next.x, next.y) > 0.98) {
        lift()
        return
      }
      at = next
      send({ kind: "touch", phase: "move", ...at })
      clearTimeout(rest)
      rest = setTimeout(lift, WHEEL_REST_MS)
    }

    element.addEventListener("wheel", scroll, { passive: false })
    return () => {
      element.removeEventListener("wheel", scroll)
      lift()
    }
  }, [send])

  function touch(
    event: PointerEvent<HTMLCanvasElement>,
    phase: "begin" | "move" | "end"
  ) {
    const point = pointOn(
      { x: event.clientX, y: event.clientY },
      event.currentTarget.getBoundingClientRect(),
      event.currentTarget,
      phase !== "begin"
    )
    if (point) send({ kind: "touch", phase, ...point })
    return Boolean(point)
  }

  function press(event: PointerEvent<HTMLCanvasElement>) {
    if (!event.isPrimary || event.button !== 0) return
    if (!touch(event, "begin")) return
    event.currentTarget.setPointerCapture(event.pointerId)
    finger.current = event.pointerId
  }

  function lift(event: PointerEvent<HTMLCanvasElement>) {
    if (finger.current !== event.pointerId) return
    finger.current = undefined
    touch(event, "end")
  }

  function type(event: KeyboardEvent<HTMLCanvasElement>) {
    const input = keyInput({
      key: event.key,
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
      isComposing: event.nativeEvent.isComposing,
    })
    if (!input) return
    event.preventDefault()
    event.stopPropagation()
    send(input)
  }

  return (
    <div className="relative size-full bg-card">
      <canvas
        aria-label={`${name} screen. Click it to type on the device.`}
        className={cn(
          "size-full touch-none object-contain outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          status !== "live" && "opacity-60"
        )}
        onKeyDown={type}
        onPaste={(event) => {
          const text = event.clipboardData.getData("text/plain")
          if (!text) return
          event.preventDefault()
          send({ kind: "text", text })
        }}
        onPointerCancel={lift}
        onPointerDown={press}
        onPointerMove={(event) => {
          if (finger.current === event.pointerId) touch(event, "move")
        }}
        onPointerUp={lift}
        ref={canvas}
        tabIndex={0}
      />
      {status !== "live" && (
        <div
          className="pointer-events-none absolute inset-0 grid place-items-center px-4 text-center text-xs text-muted-foreground"
          role="status"
        >
          Connecting to the screen…
        </div>
      )}
    </div>
  )
}
