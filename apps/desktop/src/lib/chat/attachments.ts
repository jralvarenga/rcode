import {
  deleteAttachment,
  readAttachment,
  saveAttachment,
} from "@/lib/agents/session"
import type { ChatAttachment } from "@/models/chat"

export const maxAttachments = 10
export const maxAttachmentBytes = 20 * 1024 * 1024
export const maxPreviewBytes = 200 * 1024

const textFile =
  /(?:\.(?:c|cpp|css|csv|go|h|html?|java|js|json|jsonl|jsx|kt|log|md|mdx|php|py|rb|rs|sh|sql|swift|toml|ts|tsx|txt|xml|ya?ml)|(?:^|\/)(?:Dockerfile|Makefile))$/i

/** Choosing a file again gives another object for it. */
export function isSameFile(known: File | undefined, file: File): boolean {
  return (
    known?.name === file.name &&
    known.size === file.size &&
    known.lastModified === file.lastModified &&
    known.webkitRelativePath === file.webkitRelativePath
  )
}

/** Classifies previews without trusting a file extension to execute content. */
export function getAttachmentKind(file: File): ChatAttachment["kind"] {
  if (file.type.startsWith("image/")) return "image"
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) return "pdf"
  if (file.type.startsWith("text/") || textFile.test(file.name)) return "text"
  return "file"
}

/** Formats metadata for both attachment chips and the preview dialog. */
export function describeFile(
  file: Pick<File, "name" | "size" | "type">
): string {
  const type = file.name.match(/\.([^.]+)$/)?.[1]?.toUpperCase() ?? file.type
  const size =
    file.size < 1024
      ? `${file.size} B`
      : file.size < 1024 * 1024
        ? `${(file.size / 1024).toFixed(1)} KB`
        : `${(file.size / (1024 * 1024)).toFixed(1)} MB`
  return type ? `${type} · ${size}` : size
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

/** Makes a URL to show a file with. Only images and PDFs are shown by one. */
export function createPreviewUrl(
  file: File,
  kind: ChatAttachment["kind"]
): string | undefined {
  if (kind === "image") return URL.createObjectURL(file)
  if (kind !== "pdf") return undefined
  return URL.createObjectURL(file.slice(0, file.size, "application/pdf"))
}

export function createAttachment(chatId: string, file: File): ChatAttachment {
  const kind = getAttachmentKind(file)
  return {
    id: crypto.randomUUID(),
    chatId,
    name: file.name,
    size: file.size,
    type: file.type,
    kind,
    file,
    url: createPreviewUrl(file, kind),
  }
}

/** The copies being made or made in this session, by attachment. */
const copies = new Map<string, Promise<string>>()

/**
 * Copies a file to its chat once, however often it is sent, and returns the
 * name of the copy.
 */
export function copyAttachment(attachment: ChatAttachment): Promise<string> {
  const { id, chatId, file, name, saved } = attachment
  if (saved) return Promise.resolve(saved)
  const known = copies.get(id)
  if (known) return known
  if (!file) return Promise.reject(new Error(`${name} is no longer available.`))
  const copy = saveAttachment(chatId, file)
  copies.set(id, copy)
  copy.catch(() => copies.delete(id))
  return copy
}

/** Returns the content of a file, from the chat's copy after a restart. */
export async function readFile(attachment: ChatAttachment): Promise<File> {
  const { chatId, file, name, type } = attachment
  if (file) return file
  const copy = await copyAttachment(attachment)
  return new File([await readAttachment(chatId, copy)], name, { type })
}

/** Copies a file to another chat, so deleting either one leaves the other's. */
export async function copyFile(
  attachment: ChatAttachment,
  chatId: string
): Promise<ChatAttachment> {
  const { name, size, type, kind, saved, capture } = attachment
  const copy = {
    id: crypto.randomUUID(),
    chatId,
    name,
    size,
    type,
    kind,
    capture,
  }
  try {
    const file =
      attachment.file ??
      (saved &&
        new File([await readAttachment(attachment.chatId, saved)], name, {
          type,
        }))
    if (!file) return copy
    return { ...copy, saved: await saveAttachment(chatId, file) }
  } catch {
    // One that is gone still shows by its name, as in the first chat.
    return copy
  }
}

/** Releases a file that was taken out of its chat, along with its copy. */
export function discardAttachment(attachment: ChatAttachment): void {
  const { id, chatId, saved, url } = attachment
  if (url) URL.revokeObjectURL(url)
  const copy = saved ? Promise.resolve(saved) : copies.get(id)
  copies.delete(id)
  // One that is gone already is just as good.
  copy?.then((name) => deleteAttachment(chatId, name)).catch(() => undefined)
}
