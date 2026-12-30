import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import { Channel } from "@/lib/host/channel"
import type { Link } from "@/lib/host/link"
import { openLink } from "@/lib/host/link"

type Call = (command: string, args: Record<string, unknown>) => Promise<unknown>

async function openPopoutLink(
  computer: string | undefined,
  onLost: () => void
): Promise<Link | null> {
  const address = computer
    ? await callDesktop("open_computer", { id: computer }, z.string())
    : await callDesktop("host_connection", {}, z.string().nullable())
  if (!address) return null
  const url = new URL(address)
  url.searchParams.set("preview", "true")
  return openLink(url.href, {
    onEvent: () => undefined,
    onLeave: () => Promise.resolve(),
    onLost,
  })
}

/** Draws one frame at a time and releases the subscription when hidden. */
export function watchFrames(
  session: string,
  canvas: HTMLCanvasElement,
  onError: (error: unknown) => void,
  popout?: { computer?: string }
): () => void {
  const context = canvas.getContext("2d", { alpha: false })
  let stop: (() => void) | undefined
  let isVisible = false

  function start(): () => void {
    let active = true
    const viewer = `${popout ? "popout-" : ""}${crypto.randomUUID()}`
    const frames = new Channel<ArrayBuffer>()
    const connection = popout
      ? openPopoutLink(popout.computer, () => {
          if (active) onError(new Error("The browser host disconnected."))
        })
      : Promise.resolve(null)

    const watched = connection.then(async (link) => {
      if (!active) {
        link?.close()
        return
      }
      const call: Call =
        link?.invoke ?? ((name, args) => callDesktop(name, args, z.null()))
      frames.onmessage = async (frame) => {
        if (!active) return
        try {
          const picture = await createImageBitmap(
            new Blob([frame], { type: "image/jpeg" })
          )
          try {
            if (!active) return
            const { width, height } = picture
            if (canvas.width !== width || canvas.height !== height) {
              canvas.width = width
              canvas.height = height
            }
            context?.drawImage(picture, 0, 0)
            canvas.dataset.drawn = ""
          } finally {
            picture.close()
          }
        } catch {
          // The next frame can replace a broken one.
        } finally {
          if (active)
            void call("drew_browser_frame", { viewer }).catch(() => undefined)
        }
      }
      try {
        await call("watch_browser", { session, viewer, frames })
        return { call, link }
      } catch (error) {
        link?.close()
        throw error
      }
    })
    watched.catch((error: unknown) => {
      frames.dispose()
      if (active) onError(error)
    })

    return () => {
      active = false
      frames.onmessage = () => undefined
      void watched
        .then(async (watch) => {
          if (!watch) return
          if (watch.link) watch.link.close()
          else await watch.call("leave_browser", { viewer })
        })
        .catch(() => undefined)
        .finally(() => frames.dispose())
      frames.dispose()
    }
  }

  function followVisibility(): void {
    if (document.hidden || !isVisible) {
      stop?.()
      stop = undefined
    } else {
      stop ??= start()
    }
  }

  const observer = new IntersectionObserver(([entry]) => {
    isVisible = Boolean(entry?.isIntersecting)
    followVisibility()
  })
  observer.observe(canvas)
  document.addEventListener("visibilitychange", followVisibility)
  followVisibility()
  return () => {
    observer.disconnect()
    document.removeEventListener("visibilitychange", followVisibility)
    stop?.()
  }
}
