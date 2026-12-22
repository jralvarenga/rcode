import { useEffect, useState } from "react"

import { createPreviewUrl, readFile } from "@/lib/chat/attachments"
import type { ChatAttachment } from "@/models/chat"

type Source = {
  file?: File
  url?: string
  /** Whether its content is gone. */
  isMissing?: boolean
}

/**
 * Returns the content of an attachment. After a restart it's read from the
 * chat's copy, once `isNeeded`.
 */
export function useAttachmentSource(
  attachment: ChatAttachment,
  isNeeded = true
): Source {
  const [source, setSource] = useState<Source>({})
  const { file, url } = attachment

  useEffect(() => {
    if (file || !isNeeded) return
    let isActive = true
    let made: string | undefined
    readFile(attachment).then(
      (file) => {
        if (!isActive) return
        made = createPreviewUrl(file, attachment.kind)
        setSource({ file, url: made })
      },
      () => {
        if (isActive) setSource({ isMissing: true })
      }
    )
    return () => {
      isActive = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [attachment, file, isNeeded])

  return file ? { file, url } : source
}
