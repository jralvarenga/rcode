import type { ClipboardEvent } from "react"

import { useFileDrop } from "@/hooks/chat/use-file-drop"
import { takePictures } from "@/lib/pictures/pending"
import {
  addToStrip,
  readStrip,
  removeFromStrip,
  useStrip,
} from "@/lib/pictures/strips"

/**
 * Lets a text field have pictures under it: picked, pasted or dropped. `key`
 * says what the field is for, and is `undefined` where none can go. While the
 * text is being sent (`isLocked`) it takes no more, since they'd be cleared
 * with the ones that went out.
 */
export function usePictureField(key: string | undefined, isLocked = false) {
  const pictures = useStrip(key ?? "")
  const { isDragging, ...dropping } = useFileDrop(add)

  function add(files: readonly File[]): void {
    if (!key || isLocked || !files.length) return
    const taken = takePictures(files, readStrip(key).length)
    if (taken.length) addToStrip(key, taken)
  }

  function onPaste(event: ClipboardEvent): void {
    const files = Array.from(event.clipboardData.files)
    if (!files.length) return
    event.preventDefault()
    add(files)
  }

  return {
    pictures,
    isDragging: Boolean(key) && !isLocked && isDragging,
    add,
    remove: (id: string) => {
      if (key) removeFromStrip(key, id)
    },
    /** What the box around the field listens to. */
    boxProps: key ? { ...dropping, onPaste } : {},
  }
}
