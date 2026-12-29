import { useEffect } from "react"

/**
 * Stops a file dropped outside the composer from replacing the app with that
 * file, which is what a webview does by default.
 */
export function useBlockFileDrops(view: Window = window): void {
  useEffect(() => {
    function block(event: DragEvent) {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault()
    }

    view.addEventListener("dragover", block)
    view.addEventListener("drop", block)
    return () => {
      view.removeEventListener("dragover", block)
      view.removeEventListener("drop", block)
    }
  }, [view])
}
