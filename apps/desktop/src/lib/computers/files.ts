import { saveAttachment } from "@/lib/agents/session"
import { readFile } from "@/lib/chat/attachments"
import type { ChatAttachment, Prompt } from "@/models/chat"
import type { SentFile } from "@/models/computer"

/** What a message to another computer has room for, besides its work. */
const MAX_BYTES = 40 * 1024 * 1024
/** Few enough to pass as arguments. */
const CHUNK = 0x8000

function toBase64(bytes: Uint8Array): string {
  let text = ""
  for (let at = 0; at < bytes.length; at += CHUNK) {
    text += String.fromCharCode(...bytes.subarray(at, at + CHUNK))
  }
  return btoa(text)
}

/**
 * Reads the files of messages to send them along, the latest first until there
 * is no more room. One that is left out still shows by its name.
 */
export async function packFiles(
  prompts: readonly Prompt[]
): Promise<SentFile[]> {
  const files: SentFile[] = []
  let room = MAX_BYTES
  for (const attachment of prompts
    .toReversed()
    .flatMap(({ attachments }) => attachments)) {
    if (attachment.size > room) continue
    const file = await readFile(attachment).catch(() => undefined)
    if (!file) continue
    const bytes = new Uint8Array(await file.arrayBuffer())
    room -= bytes.length
    files.push({ id: attachment.id, data: toBase64(bytes) })
  }
  return files
}

/** Saves a message's files with the chat they came to. */
export async function unpackFiles(
  prompt: Prompt,
  chatId: string,
  files: readonly SentFile[]
): Promise<Prompt> {
  const attachments = await Promise.all(
    prompt.attachments.map(async (attachment): Promise<ChatAttachment> => {
      const { name, size, type, kind, capture } = attachment
      const id = crypto.randomUUID()
      const copy = { id, chatId, name, size, type, kind, capture }
      const sent = files.find(({ id }) => id === attachment.id)
      if (!sent) return copy
      const bytes = Uint8Array.from(atob(sent.data), (one) => one.charCodeAt(0))
      const file = new File([bytes], name, { type })
      return { ...copy, saved: await saveAttachment(chatId, file) }
    })
  )
  return { ...prompt, attachments }
}
