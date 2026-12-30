import {
  createAttachment,
  discardAttachment,
  maxAttachmentBytes,
} from "@/lib/chat/attachments"
import { parsePayload } from "@/lib/remote/payload"
import { toAttachment } from "@/lib/remote/records"
import { RpcFailure } from "@/lib/remote/rpc"
import type { ChatAttachment } from "@/models/chat"
import { uploadSchema } from "@/models/remote-protocol"

/** Images sent ahead of their message that may wait at once. */
const MOST_WAITING = 40

const waiting = new Map<
  string,
  { attachment: ChatAttachment; messageId: string }
>()

/** Takes the images of a message a device is about to send. */
export function takeUploads(payload: unknown): Record<string, unknown> {
  const input = parsePayload(uploadSchema, payload)
  if (!input.success) throw failure("Those images can’t be read.")
  const { threadId, messageId, attachments } = input.data
  const files = attachments.map(({ name, mimeType, dataUrl }) => {
    const file = new File([decode(dataUrl)], name, { type: mimeType })
    if (file.size > maxAttachmentBytes) throw failure(`${name} is too large.`)
    return file
  })
  const added = files.map((file) => createAttachment(threadId, file))
  for (const attachment of added) {
    waiting.set(attachment.id, { attachment, messageId })
  }
  // The oldest belong to messages that were never sent.
  for (const [id, { attachment }] of waiting) {
    if (waiting.size <= MOST_WAITING) break
    waiting.delete(id)
    discardAttachment(attachment)
  }
  return { attachments: added.map(toAttachment) }
}

/** An image a device sent that waits for its message, to show it meanwhile. */
export function findUpload(id: string): ChatAttachment | undefined {
  return waiting.get(id)?.attachment
}

/** Hands over the images of a message that is being sent. */
export function claimUploads(
  threadId: string,
  messageId: string,
  ids: readonly string[]
): ChatAttachment[] {
  const found = ids.map((id) => {
    const upload = waiting.get(id)
    if (
      upload?.attachment.chatId !== threadId ||
      upload.messageId !== messageId
    ) {
      throw new Error("An image was lost on the way. Attach it again.")
    }
    return upload.attachment
  })
  for (const id of ids) waiting.delete(id)
  return found
}

function decode(dataUrl: string): Uint8Array<ArrayBuffer> {
  const [head, data] = dataUrl.split(",", 2)
  if (!head?.startsWith("data:") || !head.endsWith(";base64") || !data) {
    throw failure("Those images can’t be read.")
  }
  try {
    return Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))
  } catch {
    throw failure("Those images can’t be read.")
  }
}

function failure(message: string): RpcFailure {
  return new RpcFailure({ _tag: "PersistChatAttachmentsError", message })
}
