import { Channel } from "@tauri-apps/api/core"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"

/**
 * Draws a page of the browser on a canvas as it changes, until it's stopped.
 * Frames are drawn as they arrive, not on animation frames, which a hidden
 * window doesn't get. The next one comes only after this one was drawn.
 */
export function watchFrames(
  session: string,
  canvas: HTMLCanvasElement,
  onError: (error: unknown) => void,
  viewer: string = crypto.randomUUID()
): () => void {
  let isWatching = true
  const context = canvas.getContext("2d", { alpha: false })
  const frames = new Channel<ArrayBuffer>()

  async function draw(frame: ArrayBuffer): Promise<void> {
    const picture = await createImageBitmap(
      new Blob([frame], { type: "image/jpeg" })
    )
    if (isWatching) {
      const { width, height } = picture
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width
        canvas.height = height
      }
      context?.drawImage(picture, 0, 0)
      canvas.dataset.drawn = ""
    }
    picture.close()
  }

  frames.onmessage = (frame) => {
    if (!isWatching) return
    draw(frame)
      // A broken frame is replaced by the next one.
      .catch(() => undefined)
      .finally(() => {
        if (!isWatching) return
        callDesktop("drew_browser_frame", { viewer }, z.null()).catch(
          () => undefined
        )
      })
  }

  const watching = callDesktop(
    "watch_browser",
    { session, viewer, frames },
    z.null()
  )
  watching.catch((error: unknown) => {
    if (isWatching) onError(error)
  })

  return () => {
    isWatching = false
    // After it started, or it would stay behind.
    void watching
      .then(() => callDesktop("leave_browser", { viewer }, z.null()))
      .catch(() => undefined)
  }
}
