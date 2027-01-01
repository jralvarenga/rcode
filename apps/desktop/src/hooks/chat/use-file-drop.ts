import { type DragEvent, useRef, useState } from "react"

import { getDroppedFiles } from "@/lib/chat/attachments"

/**
 * Tracks nested drag targets without flickering when crossing a child. What a
 * place inside already takes, as the field of a review does, is left to it.
 * While `canTake` is false it refuses files, so the pointer says so and the
 * browser doesn't open them either.
 */
export function useFileDrop(
  add: (files: File[], hasFolder: boolean) => void,
  canTake = true
) {
  const depth = useRef(0)
  const [isDragging, setDragging] = useState(false)

  /** Shows the composer drop affordance for a file drag. */
  function onDragEnter(event: DragEvent<HTMLElement>): void {
    if (!event.dataTransfer.types.includes("Files")) return
    const isTaken = event.defaultPrevented
    event.preventDefault()
    depth.current += 1
    setDragging(canTake && !isTaken)
  }

  /** Allows file drop anywhere inside the chat workspace. */
  function onDragOver(event: DragEvent<HTMLElement>): void {
    if (!event.dataTransfer.types.includes("Files")) return
    if (event.defaultPrevented) return
    event.preventDefault()
    event.dataTransfer.dropEffect = canTake ? "copy" : "none"
  }

  /** Hides the drop affordance when the drag leaves the workspace. */
  function onDragLeave(): void {
    depth.current = Math.max(0, depth.current - 1)
    if (!depth.current) setDragging(false)
  }

  /** Consumes the dropped files instead of letting the browser open them. */
  function onDrop(event: DragEvent<HTMLElement>): void {
    if (!event.dataTransfer.types.includes("Files")) return
    const isTaken = event.defaultPrevented
    event.preventDefault()
    depth.current = 0
    setDragging(false)
    if (isTaken || !canTake) return
    const { files, hasFolder } = getDroppedFiles(event.dataTransfer)
    add(files, hasFolder)
  }

  return { isDragging, onDragEnter, onDragOver, onDragLeave, onDrop }
}
