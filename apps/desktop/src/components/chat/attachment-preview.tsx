import { FileIcon } from "lucide-react"
import { useState } from "react"

import { useAttachmentSource } from "@/hooks/chat/use-attachment-source"
import { useTextPreview } from "@/hooks/chat/use-text-preview"
import { describeFile, maxPreviewBytes } from "@/lib/chat/attachments"
import type { ChatAttachment } from "@/models/chat"

interface Props {
  attachment: ChatAttachment
}

/** Renders a bounded browser preview or a file details card. */
export function AttachmentPreview({ attachment }: Props) {
  const { kind, name, size } = attachment
  const { file, url, isMissing } = useAttachmentSource(
    attachment,
    kind !== "file"
  )
  const preview = useTextPreview(kind === "text" ? file : undefined)
  const [unavailable, setUnavailable] = useState(false)

  if (!unavailable && kind === "image" && url) {
    return (
      <img
        alt={name}
        className="mx-auto max-h-[60svh] max-w-full rounded-lg object-contain"
        onError={() => setUnavailable(true)}
        src={url}
      />
    )
  }
  if (!unavailable && kind === "pdf" && url && navigator.pdfViewerEnabled) {
    return (
      <iframe
        className="h-[60svh] w-full rounded-lg border"
        onError={() => setUnavailable(true)}
        src={url}
        title={`${name} PDF preview`}
      />
    )
  }
  if (
    kind !== "file" &&
    !isMissing &&
    (!file || (kind === "text" && !preview))
  ) {
    return (
      <p role="status" className="text-muted-foreground">
        Reading file…
      </p>
    )
  }
  if (preview && "text" in preview) {
    return (
      <div className="min-w-0 space-y-2">
        <div className="overflow-hidden rounded-lg bg-muted">
          <pre className="max-h-[55svh] scroll-fade overflow-auto p-3 font-mono text-sm">
            {preview.text || "This file is empty."}
          </pre>
        </div>
        {size > maxPreviewBytes && (
          <p className="text-xs text-muted-foreground">
            Showing the first 200 KB.
          </p>
        )}
      </div>
    )
  }
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-lg border bg-muted/40 p-4">
      <FileIcon
        aria-hidden="true"
        className="size-5 shrink-0 text-muted-foreground"
      />
      <div className="min-w-0">
        <p className="font-medium wrap-anywhere">{name}</p>
        <p className="text-muted-foreground">
          {describeFile(attachment)} · Preview unavailable
        </p>
      </div>
    </div>
  )
}
