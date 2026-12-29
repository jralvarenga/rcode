import { create } from "zustand"

import { isMacTauri } from "@/lib/platform"

export interface ChatWindow {
  chatId: string
  /** The native window's label, which is how Rust finds it. */
  label: string
  window: Window
  /** Where React draws the chat. */
  root: HTMLElement
  stopMirroring: () => void
}

/**
 * Chats shown in windows of their own. Each window is an empty document this
 * page draws into, so it shares the page's store, sessions and seat instead of
 * loading another page, which would hold chats of its own (AGENTS.md → Server).
 *
 * Only in the macOS app, which is where it was tried: a browser can't give a
 * page another native window, and Tauri's other systems weren't.
 */
export const useChatWindows = create<{
  windows: ChatWindow[]
  /** The chat whose window the person last worked in; null for the main one. */
  working: string | null
}>(() => ({ windows: [], working: null }))

export const chatWindowsSupported = isMacTauri

export function findChatWindow(chatId: string): ChatWindow | undefined {
  return useChatWindows.getState().windows.find((one) => one.chatId === chatId)
}

/** The window that shows the chat by itself, if it has one. */
export function useChatWindow(chatId: string | undefined) {
  return useChatWindows((state) =>
    state.windows.find((one) => one.chatId === chatId)
  )
}

/** The document the person is working in: a chat window's, or this page's. */
export function activeDocument(): Document {
  const { windows } = useChatWindows.getState()
  return (
    windows.find((one) => one.window.document.hasFocus())?.window.document ??
    document
  )
}

/** Whether any window of rcode's, this one or a chat's, has the focus. */
export function isAnyWindowFocused(): boolean {
  return activeDocument().hasFocus()
}

/** The documents of the open chat windows. */
export function chatWindowDocuments(): Document[] {
  return useChatWindows.getState().windows.map((one) => one.window.document)
}
