import { type RefObject, useCallback, useEffect, useRef, useState } from "react"

import { DeviceStream } from "@/lib/devices/stream"
import { showError } from "@/lib/errors"
import type { DeviceInput, Platform } from "@/models/device"

const RETRY_MS = 1000
/** After this many tries without video, screenshots take over. */
const MAX_TRIES = 4

export type StreamStatus = "connecting" | "live" | "failed"

/** Keeps a device's live screen on a canvas while the page is visible. */
export function useDeviceStream(
  canvas: RefObject<HTMLCanvasElement | null>,
  platform: Platform,
  id: string
): { status: StreamStatus; send: (input: DeviceInput) => void } {
  const [status, setStatus] = useState<StreamStatus>("connecting")
  const stream = useRef<DeviceStream | undefined>(undefined)

  useEffect(() => {
    let retry: ReturnType<typeof setTimeout> | undefined
    let tries = 0
    let hasFailed = false

    function open() {
      if (!canvas.current || hasFailed || document.hidden) return
      stream.current = new DeviceStream({ platform, id }, canvas.current, {
        onFrame: (isVideo) => {
          if (isVideo) tries = 0
          setStatus("live")
        },
        onEnd: (error, isUnsupported) => {
          stream.current = undefined
          tries += 1
          if (isUnsupported || tries >= MAX_TRIES) {
            hasFailed = true
            setStatus("failed")
            showError(error, "Couldn’t show the device live")
            return
          }
          setStatus("connecting")
          retry = setTimeout(open, RETRY_MS)
        },
      })
    }

    function close() {
      clearTimeout(retry)
      stream.current?.close()
      stream.current = undefined
    }

    function follow() {
      close()
      open()
    }

    open()
    document.addEventListener("visibilitychange", follow)
    return () => {
      document.removeEventListener("visibilitychange", follow)
      close()
    }
  }, [canvas, platform, id])

  const send = useCallback(
    (input: DeviceInput) => stream.current?.send(input),
    []
  )
  return { status, send }
}
