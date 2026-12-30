// After T3 Code's ThreadPopoutHost (MIT, see THIRD_PARTY_NOTICES).
import { Toaster } from "@repo/ui/components/toast"
import {
  type NavigateOptions,
  RouterContextProvider,
  useRouter,
} from "@tanstack/react-router"
import { useEffect, useState } from "react"
import { createPortal } from "react-dom"

import { WorkspaceFrame } from "@/components/chat/workspace-frame"
import { useBlockFileDrops } from "@/hooks/use-block-file-drops"
import { useBlockPageMenu } from "@/hooks/use-block-page-menu"
import { useChatStore } from "@/lib/chat/store"
import { ChatWindowContext } from "@/lib/chat-windows/context"
import { chatOfPath } from "@/lib/chat-windows/paths"
import {
  closeAllChatWindows,
  closeChatWindow,
  showChatWindow,
  showMainWindow,
} from "@/lib/chat-windows/store"
import { type ChatWindow, useChatWindows } from "@/lib/chat-windows/windows"
import { openPaletteFrom } from "@/lib/palette/store"
import { matchesShortcut } from "@/lib/shortcuts/store"
import { ChatPage } from "@/pages/chat-page"
import type { router as appRouter } from "@/router"

type AppRouter = typeof appRouter

/**
 * The router as a chat window uses it. The app has one router, whose address
 * is what the main window shows, so a chat window never follows it: going
 * somewhere from it shows that place in the window of the chat it names, or in
 * the main window, which comes to the front.
 */
function windowRouter(router: AppRouter): AppRouter {
  const navigate = (options: NavigateOptions) => {
    const chatId = chatOfPath(router.buildLocation(options as never).pathname)
    if (chatId && showChatWindow(chatId)) return Promise.resolve()
    showMainWindow()
    return router.navigate(options as never)
  }
  return Object.create(router, { navigate: { value: navigate } })
}

/**
 * The app-wide keys a chat window has no place for: they bring the main window
 * forward and act there. Closing and new tabs come from the menu bar.
 */
function useMainWindowKeys(view: Window, chatId: string): void {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented || event.repeat) return
      if (!matchesShortcut(event, "palette.open")) return
      event.preventDefault()
      showMainWindow()
      openPaletteFrom(chatId)
    }
    view.addEventListener("keydown", onKeyDown)
    return () => view.removeEventListener("keydown", onKeyDown)
  }, [view, chatId])
}

function ChatWindowView({ entry }: { entry: ChatWindow }) {
  const router = useRouter() as AppRouter
  const [own] = useState(() => windowRouter(router))
  const title = useChatStore(({ chats }) => chats[entry.chatId]?.title)
  const isGone = useChatStore(({ chats }) => !chats[entry.chatId])
  const isWorking = useChatWindows(({ working }) => working === entry.chatId)

  useBlockPageMenu(entry.window)
  useBlockFileDrops(entry.window)
  useMainWindowKeys(entry.window, entry.chatId)

  // A chat that was deleted has nothing left to show.
  useEffect(() => {
    if (isGone) closeChatWindow(entry.chatId)
  }, [isGone, entry.chatId])
  useEffect(() => {
    entry.window.document.title = title || "New chat"
  }, [entry.window, title])

  if (isGone) return null
  return createPortal(
    <ChatWindowContext value={entry}>
      <RouterContextProvider router={own}>
        <div className="flex h-dvh min-h-0 flex-col overflow-hidden bg-background text-foreground">
          <WorkspaceFrame>
            <ChatPage chatId={entry.chatId} key={entry.chatId} />
          </WorkspaceFrame>
        </div>
        {/* Toasts show in the window the person works in. */}
        {isWorking && <Toaster />}
      </RouterContextProvider>
    </ChatWindowContext>,
    entry.root
  )
}

/** Draws each chat that has a window of its own into it. */
export function ChatWindowsHost() {
  const windows = useChatWindows((state) => state.windows)
  // The page that draws them is going.
  useEffect(() => closeAllChatWindows, [])
  return windows.map((entry) => (
    <ChatWindowView entry={entry} key={entry.label} />
  ))
}

/** The main window's toasts, while the person works in it. */
export function MainToaster() {
  const isMain = useChatWindows(({ working }) => working === null)
  return isMain ? <Toaster /> : null
}
