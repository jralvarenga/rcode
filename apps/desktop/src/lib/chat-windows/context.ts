import { createContext, use } from "react"

import type { ChatWindow } from "@/lib/chat-windows/windows"

/**
 * The chat window this part of the page is drawn in, if any. There the
 * globals `window` and `document` are the main window's, so sizes, focus and
 * listeners go through this.
 */
export const ChatWindowContext = createContext<ChatWindow | null>(null)

/** The chat window this is drawn in, or null in the main window. */
export function useOwnChatWindow(): ChatWindow | null {
  return use(ChatWindowContext)
}

/** The window that shows this part of the page. */
export function useOwnerWindow(): Window {
  return use(ChatWindowContext)?.window ?? window
}
