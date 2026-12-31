import { useQuery } from "@tanstack/react-query"
import type { PointerEvent } from "react"
import { useCallback, useEffect, useRef, useState } from "react"

import { LiveScreen } from "@/components/devices/live-screen"
import { useDeviceHub } from "@/hooks/devices/use-device-hub"
import { keyInput } from "@/lib/devices/input"
import { KeyQueue } from "@/lib/devices/key-queue"
import { canDecode } from "@/lib/devices/stream"
import { showError } from "@/lib/errors"
import { invoke } from "@/lib/host/host"
import { whileFocused } from "@/lib/on-screen"
import type { Platform } from "@/models/device"

type Point = { x: number; y: number }

function screenPoint(
  event: PointerEvent<HTMLImageElement>,
  clamp: boolean
): Point | undefined {
  const image = event.currentTarget
  const bounds = image.getBoundingClientRect()
  const scale = Math.min(
    bounds.width / image.naturalWidth,
    bounds.height / image.naturalHeight
  )
  const left = bounds.left + (bounds.width - image.naturalWidth * scale) / 2
  const top = bounds.top + (bounds.height - image.naturalHeight * scale) / 2
  const x = Math.floor((event.clientX - left) / scale)
  const y = Math.floor((event.clientY - top) / scale)
  if (!scale || !image.naturalWidth || !image.naturalHeight) return
  if (
    !clamp &&
    (x < 0 || y < 0 || x >= image.naturalWidth || y >= image.naturalHeight)
  )
    return
  return {
    x: Math.max(0, Math.min(x, image.naturalWidth - 1)),
    y: Math.max(0, Math.min(y, image.naturalHeight - 1)),
  }
}

type Size = { width: number; height: number }

/** How often a screenshot is taken, without a live stream. */
const FRAME_MS = 1200

interface Props {
  platform: Platform
  id: string
  name: string
  /** Hears the screen's own size, once it's known and when it changes. */
  onSize?: (size: Size) => void
  /** Shown over other apps, so it keeps updating without rcode's focus. */
  isOverApps?: boolean
}

/** A running device's screen, live once that is set up. */
export function DeviceScreen(props: Props) {
  const hub = useDeviceHub()
  const [hasFailed, setHasFailed] = useState(false)
  const fail = useCallback(() => setHasFailed(true), [])
  if (hub.isPending) return null
  return hub.data?.isInstalled && canDecode() && !hasFailed ? (
    <LiveScreen {...props} onFail={fail} />
  ) : (
    <StillScreen {...props} />
  )
}

/** The screen as a new screenshot every moment. */
function StillScreen({ platform, id, name, onSize, isOverApps }: Props) {
  const frame = useQuery({
    queryKey: ["device-frame", platform, id],
    queryFn: () => invoke<ArrayBuffer>("device_frame", { platform, id }),
    refetchInterval: isOverApps ? FRAME_MS : whileFocused(FRAME_MS),
    retry: false,
    gcTime: 0,
    structuralSharing: false,
  })
  const [src, setSrc] = useState<string>()
  // One queue per screen: the component is keyed by device, so a new device
  // gets its own, and what waits is dropped when this one goes.
  const [keys] = useState(
    () =>
      new KeyQueue(
        async (input) => {
          await invoke("android_input", { id, input })
          void frame.refetch()
        },
        (error) => showError(error, "Couldn’t send keyboard input")
      )
  )
  useEffect(() => () => keys.clear(), [keys])
  // A device that went away takes what was waiting for it along.
  useEffect(() => {
    if (frame.isError) keys.clear()
  }, [frame.isError, keys])
  const screenSize = useRef<{ width: number; height: number } | undefined>(
    undefined
  )
  const gesture = useRef<
    { pointer: number; point: Point; width: number; height: number } | undefined
  >(undefined)

  useEffect(() => {
    if (!frame.data) return
    const url = URL.createObjectURL(
      new Blob([frame.data], { type: "image/png" })
    )
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [frame.data])

  function startGesture(event: PointerEvent<HTMLImageElement>) {
    if (!event.isPrimary || event.button !== 0 || frame.isError) return
    const point = screenPoint(event, false)
    if (!point) return
    event.currentTarget.setPointerCapture(event.pointerId)
    gesture.current = {
      point,
      pointer: event.pointerId,
      width: event.currentTarget.naturalWidth,
      height: event.currentTarget.naturalHeight,
    }
  }

  function endGesture(event: PointerEvent<HTMLImageElement>) {
    const start = gesture.current
    if (start?.pointer !== event.pointerId || frame.isError) return
    gesture.current = undefined
    if (
      start.width !== event.currentTarget.naturalWidth ||
      start.height !== event.currentTarget.naturalHeight
    )
      return
    const point = screenPoint(event, true)
    if (!point) return
    const { x, y } = start.point
    const input =
      Math.hypot(point.x - x, point.y - y) < 12
        ? { kind: "tap", x, y }
        : { kind: "swipe", x, y, to_x: point.x, to_y: point.y }
    void invoke("android_input", { id, input })
      .then(() => frame.refetch())
      .catch((error) => showError(error, "Couldn’t send touch input"))
  }

  if (
    !src ||
    (platform === "android" && id.startsWith("physical:") && frame.isError)
  ) {
    return (
      <div
        className="grid size-full place-items-center px-4 text-center text-xs text-muted-foreground"
        role="status"
      >
        {frame.isError
          ? "Waiting for the device screen…"
          : "Connecting to the screen…"}
      </div>
    )
  }

  const android = platform === "android"
  const physical = android && id.startsWith("physical:")

  function sendKey(input: ReturnType<typeof keyInput>) {
    if (!input || frame.isError) return
    if (input.kind === "text" || input.kind === "press") keys.push(input)
  }
  return (
    <div className="relative size-full bg-card">
      {/** The original dimensions also map pointer input to Android screen coordinates. */}
      <img
        alt={`${name} screen`}
        className={`size-full object-contain select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset ${android ? "touch-none" : ""}`}
        tabIndex={physical ? 0 : undefined}
        onKeyDown={
          physical
            ? (event) => {
                const input = keyInput({
                  key: event.key,
                  ctrlKey: event.ctrlKey,
                  metaKey: event.metaKey,
                  isComposing: event.nativeEvent.isComposing,
                })
                if (!input) return
                event.preventDefault()
                event.stopPropagation()
                sendKey(input)
              }
            : undefined
        }
        onPaste={
          physical
            ? (event) => {
                const text = event.clipboardData.getData("text/plain")
                if (!text) return
                event.preventDefault()
                sendKey({ kind: "text", text })
              }
            : undefined
        }
        draggable={false}
        onLoad={({ currentTarget }) => {
          const size = {
            width: currentTarget.naturalWidth,
            height: currentTarget.naturalHeight,
          }
          const before = screenSize.current
          // A turned or resized screen isn't where those keys were aimed.
          if (
            before &&
            (before.width !== size.width || before.height !== size.height)
          )
            keys.clear()
          screenSize.current = size
          onSize?.(size)
        }}
        onPointerDown={android ? startGesture : undefined}
        onPointerUp={android ? endGesture : undefined}
        onPointerCancel={() => {
          gesture.current = undefined
        }}
        src={src}
      />
      {frame.isError && (
        <div
          role="status"
          className="pointer-events-none absolute inset-x-4 bottom-4 rounded-md border bg-card px-2 py-1 text-center text-xs"
        >
          Reconnecting…
        </div>
      )}
    </div>
  )
}
