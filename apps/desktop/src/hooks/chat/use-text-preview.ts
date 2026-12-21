import { useEffect, useState } from "react"

import { maxPreviewBytes } from "@/lib/chat/attachments"

type Preview = { text: string } | { error: true }

/** Reads only the leading bytes of a text attachment while its preview is open. */
export function useTextPreview(file: File | undefined): Preview | undefined {
  const [preview, setPreview] = useState<Preview>()

  useEffect(() => {
    if (!file) return
    let active = true
    file
      .slice(0, maxPreviewBytes)
      .text()
      .then(
        (text) => {
          if (active) setPreview({ text })
        },
        () => {
          if (active) setPreview({ error: true })
        }
      )
    return () => {
      active = false
    }
  }, [file])

  return preview
}
