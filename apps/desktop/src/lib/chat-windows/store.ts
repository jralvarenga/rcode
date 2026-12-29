// Chats in windows of their own (FR-CH-3), after T3 Code's thread pop-outs
// (MIT, see THIRD_PARTY_NOTICES).
import { listen as listenTauri } from "@tauri-apps/api/event"

import { openChat } from "@/lib/chat/history"
import { useChatStore } from "@/lib/chat/store"
import {
  type ChatWindow,
  findChatWindow,
  useChatWindows,
} from "@/lib/chat-windows/windows"
import { showError } from "@/lib/errors"
import { invoke } from "@/lib/host/host"

/** Brings the chat's window to the front, and says whether it has one. */
export function showChatWindow(chatId: string): boolean {
  const open = findChatWindow(chatId)
  if (open) void invoke("show_chat_window", { label: open.label })
  return Boolean(open)
}

/** Brings the main window to the front. */
export function showMainWindow(): void {
  void invoke("show_main_window").catch(() => undefined)
}

/**
 * Copies this page's styles and root attributes into `child`, and keeps them
 * current, so themes and light or dark follow. `data-tauri` stays out: it
 * makes the sidebar see-through to a vibrancy this window doesn't have.
 */
export function mirrorStyles(child: Document): () => void {
  const copies = new Map<Node, Node>()
  const syncHead = () => {
    const sources = document.head.querySelectorAll(
      'style, link[rel="stylesheet"]'
    )
    const live = new Set<Node>(sources)
    for (const [source, copy] of copies) {
      if (live.has(source)) continue
      copy.parentNode?.removeChild(copy)
      copies.delete(source)
    }
    for (const source of sources) {
      const previous = copies.get(source)
      if (previous && previous.textContent === source.textContent) continue
      const copy = child.importNode(source, true)
      // An empty document's base address isn't always this page's.
      if (source instanceof HTMLLinkElement && copy instanceof Element) {
        copy.setAttribute("href", source.href)
      }
      if (previous) previous.parentNode?.replaceChild(copy, previous)
      else child.head.appendChild(copy)
      copies.set(source, copy)
    }
  }
  const syncRoot = () => {
    const source = document.documentElement
    const target = child.documentElement
    for (const name of target.getAttributeNames()) {
      if (!source.hasAttribute(name)) target.removeAttribute(name)
    }
    for (const name of source.getAttributeNames()) {
      if (name === "data-tauri") continue
      target.setAttribute(name, source.getAttribute(name) ?? "")
    }
  }
  syncHead()
  syncRoot()
  const head = new MutationObserver(syncHead)
  head.observe(document.head, {
    childList: true,
    subtree: true,
    characterData: true,
  })
  const root = new MutationObserver(syncRoot)
  root.observe(document.documentElement, { attributes: true })
  return () => {
    head.disconnect()
    root.disconnect()
  }
}

/**
 * A node made by another window's document isn't an instance of this page's
 * `Element`, which breaks `instanceof` checks in rcode and its libraries. The
 * chat window's document makes them with this page's instead, and adopts them
 * when they're inserted.
 */
function makeNodesHere(child: Document): void {
  Object.defineProperties(child, {
    createElement: { value: document.createElement.bind(document) },
    createElementNS: { value: document.createElementNS.bind(document) },
    createTextNode: { value: document.createTextNode.bind(document) },
    createComment: { value: document.createComment.bind(document) },
    createDocumentFragment: {
      value: document.createDocumentFragment.bind(document),
    },
  })
}

/** A chat drawn before its styles arrive is measured unstyled. */
function stylesLoaded(child: Document): Promise<unknown> {
  const pending = [
    ...child.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'),
  ].filter((link) => link.sheet === null)
  return Promise.all(
    pending.map(
      (link) =>
        new Promise((resolve) => {
          link.addEventListener("load", resolve, { once: true })
          link.addEventListener("error", resolve, { once: true })
        })
    )
  )
}

// `window.open` reuses a window with the same name, and a closing one keeps it
// for a moment. A fresh one each time always makes a new window.
let opened = 0
const opening = new Set<string>()

let isListening = false
/** Rust says when a window is gone, whoever closed it. */
function listenForClosing(): void {
  if (isListening) return
  isListening = true
  void listenTauri<string>("chat-window-closed", ({ payload }) => {
    const gone = useChatWindows
      .getState()
      .windows.find((one) => one.label === payload)
    if (gone) forget(gone)
  })
  window.addEventListener("focus", () =>
    useChatWindows.setState({ working: null })
  )
}

/**
 * Opens the chat in a window of its own, or raises the one it has. Throws when
 * the window couldn't be made, and leaves the chat where it was.
 */
export async function openChatWindow(chatId: string): Promise<void> {
  if (showChatWindow(chatId) || opening.has(chatId)) return
  opening.add(chatId)
  let child: Window | null = null
  let stopMirroring: (() => void) | undefined
  try {
    // A saved chat's messages are read when it's first shown.
    await openChat(chatId)
    if (!useChatStore.getState().chats[chatId]) {
      throw new Error("That chat isn’t there anymore.")
    }
    opened += 1
    const label = `chat-${opened}-${chatId}`.slice(0, 69)
    await invoke("allow_chat_window", { label })
    child = window.open("about:blank", label, "popup")
    if (!child) throw new Error("macOS didn’t make the window.")
    listenForClosing()
    makeNodesHere(child.document)
    child.document.title = useChatStore.getState().chats[chatId]?.title ?? ""
    stopMirroring = mirrorStyles(child.document)
    await stylesLoaded(child.document)
    if (child.closed) return
    const root = document.createElement("div")
    root.className = "contents"
    child.document.body.appendChild(root)
    const entry: ChatWindow = {
      chatId,
      label,
      window: child,
      root,
      stopMirroring,
    }
    child.addEventListener("focus", () =>
      useChatWindows.setState({ working: chatId })
    )
    useChatWindows.setState((state) => ({
      windows: [...state.windows, entry],
      working: chatId,
    }))
    child = null
    stopMirroring = undefined
  } finally {
    // What didn't finish leaves nothing behind.
    stopMirroring?.()
    child?.close()
    opening.delete(chatId)
  }
}

function forget(entry: ChatWindow): void {
  entry.stopMirroring()
  useChatWindows.setState((state) => ({
    windows: state.windows.filter((one) => one !== entry),
    working: state.working === entry.chatId ? null : state.working,
  }))
}

/** Closes the chat's window, which brings the chat back to the main window. */
export function closeChatWindow(chatId: string): void {
  const entry = findChatWindow(chatId)
  if (!entry) return
  forget(entry)
  void invoke("close_chat_window", { label: entry.label }).catch(() =>
    entry.window.close()
  )
}

/** Closes every chat window, as when the page that draws them goes. */
export function closeAllChatWindows(): void {
  for (const entry of useChatWindows.getState().windows) {
    closeChatWindow(entry.chatId)
  }
}

/**
 * Closes the chat's window and shows the chat in the main window, which comes
 * to the front.
 */
export function returnToMainWindow(chatId: string): void {
  closeChatWindow(chatId)
  showMainWindow()
  const address = { to: "/chats/$chatId", params: { chatId } } as const
  void import("@/router").then(({ router }) => router.navigate(address))
}

/** Opens the chat in its own window, and says so when it can't. */
export function popOutChat(chatId: string): void {
  openChatWindow(chatId).catch((error: unknown) =>
    showError(error, "Couldn’t open the chat’s window")
  )
}
