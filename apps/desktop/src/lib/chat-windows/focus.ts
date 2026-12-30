import { useChatWindows } from "@/lib/chat-windows/windows"

const EVENTS = ["focus", "blur"] as const

/**
 * Calls `onChange` when any of rcode's windows, the main one or a chat's,
 * gets or loses the focus, chat windows opened later included.
 */
export function onAnyWindowFocus(onChange: () => void): () => void {
  const attached = new Set<Window>()
  const attach = () => {
    const views = new Set([
      window,
      ...useChatWindows.getState().windows.map((one) => one.window),
    ])
    for (const view of views) {
      if (attached.has(view)) continue
      for (const name of EVENTS) view.addEventListener(name, onChange)
      attached.add(view)
    }
    for (const view of attached) {
      if (views.has(view)) continue
      for (const name of EVENTS) view.removeEventListener(name, onChange)
      attached.delete(view)
    }
  }
  attach()
  const stop = useChatWindows.subscribe(attach)
  return () => {
    stop()
    for (const view of attached) {
      for (const name of EVENTS) view.removeEventListener(name, onChange)
    }
  }
}
