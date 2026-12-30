import { useEffect } from "react"

/**
 * Hides the webview's own right-click menu, which offers to reload the page.
 * It stays where it helps: in text fields, on links and on selected text.
 * rcode's menus open by themselves. A chat window passes its own `view`.
 */
export function useBlockPageMenu(view: Window = window): void {
  useEffect(() => {
    function block(event: MouseEvent) {
      const { target } = event
      const isUseful =
        target instanceof Element &&
        target.closest("input, textarea, [contenteditable], main a[href]")
      const selection = view.getSelection()
      const isSelected =
        target instanceof Node &&
        selection?.isCollapsed === false &&
        selection.containsNode(target, true)
      if (!isUseful && !isSelected) event.preventDefault()
    }

    view.addEventListener("contextmenu", block)
    return () => view.removeEventListener("contextmenu", block)
  }, [view])
}
