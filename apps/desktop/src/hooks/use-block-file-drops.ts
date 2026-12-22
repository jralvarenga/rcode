import { useEffect } from "react"

/**
 * Stops a file dropped outside the composer from replacing the app with that
 * file, which is what a webview does by default.
 */
export function useBlockFileDrops(): void {
  useEffect(() => {
    function block(event: DragEvent) {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault()
    }

    window.addEventListener("dragover", block)
    window.addEventListener("drop", block)
    return () => {
      window.removeEventListener("dragover", block)
      window.removeEventListener("drop", block)
    }
  }, [])
}
