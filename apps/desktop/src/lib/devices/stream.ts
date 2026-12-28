import { Channel } from "@tauri-apps/api/core"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import { queueInput } from "@/lib/devices/input"
import type { DeviceInput, Platform } from "@/models/device"

/** What the first byte of a message says it is. See stream.rs. */
const DESCRIPTION = 1
const KEY = 2
const PICTURE = 4
const PARAMETERS = 5
/** Frames that can wait for the decoder before more are asked for. */
const MAX_DECODING = 10
const ACKNOWLEDGE_MS = 50

type Events = {
  /** The screen is on the canvas, as video or as a still until it starts. */
  onFrame: (isVideo: boolean) => void
  /** It ended on its own. `isUnsupported` when this webview can't play it. */
  onEnd: (error: Error, isUnsupported: boolean) => void
}

/** The decoder's name for a stream, from its profile and level bytes. */
export function codecName(bytes: Uint8Array): string {
  const hex = [...bytes.subarray(1, 4)].map((byte) =>
    byte.toString(16).padStart(2, "0")
  )
  return `avc1.${hex.join("")}`
}

export const canDecode = () => typeof VideoDecoder !== "undefined"

/** One device's live screen, drawn on a canvas. After T3 Code's stream client. */
export class DeviceStream {
  private readonly id = crypto.randomUUID()
  private readonly canvas: HTMLCanvasElement
  private readonly events: Events
  private readonly context: CanvasRenderingContext2D | null
  private decoder: VideoDecoder | undefined
  private needsKey = true
  private hasVideo = false
  /** How far a simulator's picture is turned to see it upright, clockwise. */
  private degrees = 0
  private isOver = false
  private time = 0
  private unread = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private waiting: DeviceInput[] = []
  private isSending = false

  constructor(
    device: { platform: Platform; id: string },
    canvas: HTMLCanvasElement,
    events: Events
  ) {
    this.canvas = canvas
    this.events = events
    this.context = canvas.getContext("2d")
    const onEvent = new Channel<
      ArrayBuffer | { error: string } | { degrees: number }
    >()
    onEvent.onmessage = (message) => {
      if (this.isOver) return
      if (message instanceof ArrayBuffer) this.read(new Uint8Array(message))
      else if ("degrees" in message) this.degrees = message.degrees
      else this.end(new Error(message.error))
    }
    void callDesktop(
      "open_device_stream",
      { stream: this.id, ...device, onEvent },
      z.null()
    ).catch((error: Error) => this.end(error))
  }

  /** Passes on what the person does, in order, one call at a time. */
  send(input: DeviceInput): void {
    if (this.isOver) return
    this.waiting = queueInput(this.waiting, input)
    if (!this.isSending) void this.flush()
  }

  close(): void {
    if (this.isOver) return
    this.isOver = true
    clearTimeout(this.timer)
    if (this.decoder?.state !== "closed") this.decoder?.close()
    void callDesktop(
      "close_device_stream",
      { stream: this.id },
      z.null()
    ).catch(() => undefined)
  }

  private end(error: Error, isUnsupported = false): void {
    if (this.isOver) return
    this.close()
    this.events.onEnd(error, isUnsupported)
  }

  private async flush(): Promise<void> {
    this.isSending = true
    while (this.waiting.length && !this.isOver) {
      const inputs = this.waiting
      this.waiting = []
      await callDesktop(
        "send_device_input",
        { stream: this.id, inputs },
        z.null()
      ).catch((error: Error) => this.end(error))
    }
    this.isSending = false
  }

  private read(message: Uint8Array): void {
    const [kind] = message
    const data = message.subarray(1)
    if (kind === DESCRIPTION) this.configure(data, data)
    else if (kind === PARAMETERS) this.configure(data)
    else if (kind === PICTURE) void this.showPicture(data)
    else this.decode(data, kind === KEY)
  }

  private configure(parameters: Uint8Array, description?: Uint8Array): void {
    if (this.decoder?.state !== "closed") this.decoder?.close()
    const decoder = new VideoDecoder({
      output: (frame) => this.draw(frame),
      error: (error) => {
        if (this.decoder !== decoder) return
        this.end(error, error.name === "NotSupportedError")
      },
    })
    this.decoder = decoder
    this.needsKey = true
    decoder.configure({
      codec: codecName(parameters),
      description,
      optimizeForLatency: true,
    })
  }

  private decode(data: Uint8Array, isKey: boolean): void {
    this.unread += 1
    this.timer ??= setTimeout(() => this.acknowledge(), ACKNOWLEDGE_MS)
    if (this.decoder?.state !== "configured") return
    if (this.needsKey && !isKey) return
    this.needsKey = false
    this.time += 1
    this.decoder.decode(
      new EncodedVideoChunk({
        type: isKey ? "key" : "delta",
        timestamp: this.time,
        data,
      })
    )
  }

  /** Asks for more frames, unless the decoder has enough to do. */
  private acknowledge(): void {
    this.timer = undefined
    if (this.isOver) return
    if ((this.decoder?.decodeQueueSize ?? 0) > MAX_DECODING) {
      this.timer = setTimeout(() => this.acknowledge(), ACKNOWLEDGE_MS)
      return
    }
    const frames = this.unread
    this.unread = 0
    void callDesktop(
      "read_device_stream",
      { stream: this.id, frames },
      z.null()
    ).catch(() => undefined)
  }

  private draw(frame: VideoFrame): void {
    if (!this.isOver) {
      this.hasVideo = true
      this.paint(frame, frame.displayWidth, frame.displayHeight)
    }
    frame.close()
  }

  /** A still to look at until the video starts. */
  private async showPicture(data: Uint8Array): Promise<void> {
    const blob = new Blob([data.slice()], { type: "image/jpeg" })
    const picture = await createImageBitmap(blob).catch(() => undefined)
    if (!picture) return
    if (!this.hasVideo && !this.isOver) {
      this.paint(picture, picture.width, picture.height)
    }
    picture.close()
  }

  private paint(source: CanvasImageSource, width: number, height: number) {
    const isSideways = this.degrees % 180 !== 0
    const [across, down] = isSideways ? [height, width] : [width, height]
    // Setting its size, even to the same one, clears a canvas.
    if (this.canvas.width !== across) this.canvas.width = across
    if (this.canvas.height !== down) this.canvas.height = down
    this.context?.setTransform(1, 0, 0, 1, across / 2, down / 2)
    this.context?.rotate((this.degrees * Math.PI) / 180)
    this.context?.drawImage(source, -width / 2, -height / 2, width, height)
    this.events.onFrame(this.hasVideo)
  }
}
