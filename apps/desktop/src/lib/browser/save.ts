import { stopRecording } from "@/lib/browser/engine"
import type { BrowserTab } from "@/lib/browser/store"
import { maxAttachments } from "@/lib/chat/attachments"
import { addDraftFiles, changeDraft } from "@/lib/chat/drafts"
import { fileName } from "@/lib/chat/media"
import { useChatStore } from "@/lib/chat/store"
import type { ChatAttachment } from "@/models/chat"

/** Turns a picture of a page into a file to attach. */
export function pictureFile(data: string, name: string): File {
  const bytes = Uint8Array.from(atob(data), (char) => char.charCodeAt(0))
  return new File([bytes], name, {
    type: "image/png",
    lastModified: Date.now(),
  })
}

/** Attaches a picture to the message being written in a tab's chat. */
export function attachPicture(chatId: string, data: string, name: string) {
  addDraftFiles(chatId, [pictureFile(data, name)])
}

/** Ends a recording and attaches its video to the chat's next message. */
export async function attachRecording(tab: BrowserTab): Promise<void> {
  const { chatId } = tab
  const { path, bytes } = await stopRecording(tab.id)
  const name = fileName(path)
  const known = useChatStore.getState().drafts[chatId]?.attachments ?? []
  if (known.length >= maxAttachments) {
    throw new Error(
      `The message has ${maxAttachments} files already. The recording is at ${path}.`
    )
  }
  const video: ChatAttachment = {
    id: crypto.randomUUID(),
    chatId,
    name,
    size: bytes,
    type: name.endsWith(".mp4") ? "video/mp4" : "video/webm",
    kind: "file",
    // It's among the chat's files already.
    saved: name,
  }
  changeDraft(chatId, { attachments: [...known, video] })
}
