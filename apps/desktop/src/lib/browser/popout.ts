import { z } from "zod"

import { type Preview, usePlayerStore } from "@/lib/browser/player-store"
import { findTab, useBrowserStore } from "@/lib/browser/store"
import type { Size } from "@/lib/browser/viewport"
import { callDesktop, onDesktopEvent } from "@/lib/desktop"
import { useHost } from "@/lib/host/host"
import { isDesktopApp } from "@/lib/platform"

let session: string | undefined
/** Told when the window that is open closes. */
let onClosed: (() => void) | undefined

/** Shows a preview in a small window over other apps, instead of any other. */
export async function openPopout(
  chatId: string,
  preview: Preview,
  words: { title: string; from: string | undefined },
  size: Size
): Promise<void> {
  if (usePlayerStore.getState().popout) await closePopout()
  const shown =
    preview.kind === "browser"
      ? {
          kind: preview.kind,
          session: findTab(preview.tabId)?.session,
          computer: useHost.getState().computer?.id,
        }
      : { kind: preview.kind, platform: preview.platform, id: preview.id }
  if (shown.kind === "browser" && !shown.session) {
    throw new Error("The page isn’t open yet.")
  }
  const query = new URLSearchParams()
  for (const [name, value] of Object.entries({ ...shown, ...words })) {
    if (value !== undefined) query.set(name, value)
  }
  await callDesktop(
    "open_popout",
    { query: query.toString(), ...size },
    z.null()
  )
  session = shown.kind === "browser" ? shown.session : undefined
  usePlayerStore.setState({ popout: { chatId, preview } })
}

export async function closePopout(): Promise<void> {
  const closed = new Promise<void>((done) => {
    onClosed = done
    // It may be gone already.
    setTimeout(done, 1000)
  })
  await callDesktop("close_popout", {}, z.null())
  await closed
}

let isStarted = false

/** Follows the small window. `openChat` shows the chat it was from. */
export function startPopout(openChat: (chatId: string) => void): void {
  if (isStarted || !isDesktopApp) return
  isStarted = true
  onDesktopEvent("popout-closed", z.unknown(), () => {
    usePlayerStore.setState({ popout: undefined })
    onClosed?.()
    onClosed = undefined
  })
  onDesktopEvent("popout-return", z.unknown(), () => {
    const chatId = usePlayerStore.getState().popout?.chatId
    if (chatId) openChat(chatId)
  })
  // A page that closed, or a browser that ended, has nothing left to show.
  useBrowserStore.subscribe(() => {
    const preview = usePlayerStore.getState().popout?.preview
    if (preview?.kind !== "browser" || session === undefined) return
    if (findTab(preview.tabId)?.session === session) return
    session = undefined
    closePopout().catch(() => undefined)
  })
}
