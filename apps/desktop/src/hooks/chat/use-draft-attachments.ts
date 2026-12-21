import { useEffect, useRef, useState } from "react"

import {
  getAttachmentKind,
  maxAttachmentBytes,
  maxAttachments,
  revokeAttachment,
  sameFile,
} from "@/lib/chat/attachments"
import type { ChatAttachment } from "@/models/chat"

/** Owns draft files until they are removed, discarded, or taken by a message. */
export function useDraftAttachments() {
  const draft = useRef<ChatAttachment[]>([])
  const [attachments, setAttachments] = useState<ChatAttachment[]>([])
  const [notice, setNotice] = useState("")

  useEffect(() => {
    return () => {
      draft.current.forEach(revokeAttachment)
      draft.current = []
    }
  }, [])

  /** Attaches valid, distinct files and reports rejected files inline. */
  function add(files: readonly File[], hasFolder = false): void {
    const next = [...draft.current]
    const issues = new Set<string>()
    if (hasFolder) issues.add("Attach individual files, not folders.")
    for (const file of files) {
      if (next.some((attachment) => sameFile(attachment.file, file))) continue
      if (file.size > maxAttachmentBytes) {
        issues.add("Files must be 20 MB or smaller.")
        continue
      }
      if (next.length >= maxAttachments) {
        issues.add("You can attach up to 10 files per message.")
        break
      }
      const kind = getAttachmentKind(file)
      next.push({
        id: crypto.randomUUID(),
        file,
        kind,
        url:
          kind === "image" || kind === "pdf"
            ? URL.createObjectURL(
                kind === "pdf"
                  ? file.slice(0, file.size, "application/pdf")
                  : file
              )
            : undefined,
      })
    }
    draft.current = next
    setAttachments(next)
    setNotice([...issues].join(" "))
  }

  /** Removes one file and releases its preview URL. */
  function remove(id: string): void {
    const attachment = draft.current.find((item) => item.id === id)
    if (!attachment) return
    revokeAttachment(attachment)
    const next = draft.current.filter((item) => item !== attachment)
    draft.current = next
    setAttachments(next)
    setNotice("")
  }

  /** Clears the draft, handing its files and preview URLs to the caller. */
  function take(): ChatAttachment[] {
    const files = draft.current
    draft.current = []
    setAttachments([])
    setNotice("")
    return files
  }

  return { attachments, notice, add, remove, take }
}
