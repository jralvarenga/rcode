import type { ChatAttachment } from "@/models/chat"

export const maxAttachments = 10
export const maxAttachmentBytes = 20 * 1024 * 1024
export const maxPreviewBytes = 200 * 1024

const textFile =
  /(?:\.(?:c|cpp|css|csv|go|h|html?|java|js|json|jsonl|jsx|kt|log|md|mdx|php|py|rb|rs|sh|sql|swift|toml|ts|tsx|txt|xml|ya?ml)|(?:^|\/)(?:Dockerfile|Makefile))$/i

/** Classifies previews without trusting a file extension to execute content. */
export function getAttachmentKind(file: File): ChatAttachment["kind"] {
  if (file.type.startsWith("image/")) return "image"
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) return "pdf"
  if (file.type.startsWith("text/") || textFile.test(file.name)) return "text"
  return "file"
}

/** Formats metadata for both attachment chips and the preview dialog. */
export function describeFile(file: File): string {
  const type = file.name.match(/\.([^.]+)$/)?.[1]?.toUpperCase() ?? file.type
  const size =
    file.size < 1024
      ? `${file.size} B`
      : file.size < 1024 * 1024
        ? `${(file.size / 1024).toFixed(1)} KB`
        : `${(file.size / (1024 * 1024)).toFixed(1)} MB`
  return type ? `${type} · ${size}` : size
}

/** Detects duplicates picked from different browser surfaces. */
export function sameFile(first: File, second: File): boolean {
  return (
    first.name === second.name &&
    first.size === second.size &&
    first.lastModified === second.lastModified
  )
}

/** Reads drop files synchronously and skips directory entries. */
export function getDroppedFiles(transfer: DataTransfer): {
  files: File[]
  hasFolder: boolean
} {
  const items = Array.from(transfer.items).filter(
    (item) => item.kind === "file"
  )
  if (!items.length)
    return { files: Array.from(transfer.files), hasFolder: false }

  const files: File[] = []
  let hasFolder = false
  for (const item of items) {
    if (item.webkitGetAsEntry?.()?.isDirectory) {
      hasFolder = true
      continue
    }
    const file = item.getAsFile()
    if (file) files.push(file)
  }
  return { files, hasFolder }
}

/** Releases an attachment once its owner no longer renders it. */
export function revokeAttachment(attachment: ChatAttachment): void {
  if (attachment.url) URL.revokeObjectURL(attachment.url)
}
