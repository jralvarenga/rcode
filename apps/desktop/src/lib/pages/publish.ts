import { appendHtml } from "@/lib/chat/events"
import { useChatStore } from "@/lib/chat/store"
import { invoke } from "@/lib/host/host"
import { embedImages } from "@/lib/pages/images"
import { otherFolders } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"
import { folderChatOf } from "@/lib/side-chats/context"
import { workFolder } from "@/lib/worktrees/workspace"
import type { Conversation } from "@/models/chat"

const MAX_RENDER_LENGTH = 4 * 1024 * 1024

export async function publishPage(
  input: { html?: string; path?: string; title?: string },
  chat: Conversation,
  turnId: string | undefined
) {
  const { html: inline, path, title } = input
  if ((inline === undefined) === (path === undefined)) {
    throw new Error("Provide exactly one of html or path.")
  }
  if (!turnId || chat.turns.at(-1)?.status !== "running") {
    throw new Error("There is no active reply for this page.")
  }

  const folder = workFolder(chat)
  const read = (path: string, isImage: boolean) =>
    invoke<ArrayBuffer>("page_file", {
      chatId: folderChatOf(chat),
      folder,
      otherFolders: otherFolders(
        useProjectStore.getState().projects,
        chat.folder
      ),
      path,
      isImage,
    })
  const source =
    path === undefined
      ? (inline ?? "")
      : new TextDecoder("utf-8", { fatal: true }).decode(
          await read(path, false)
        )
  if (!source.trim() || source.length > MAX_RENDER_LENGTH) {
    throw new Error("Supply a nonempty HTML page under 4 MiB.")
  }

  const { checkPage } = await import("@/lib/pages/check")
  const { html, missing } = await embedImages(
    source,
    (path) => read(path, true),
    MAX_RENDER_LENGTH
  )
  const { height, notes, text } = await checkPage(html)
  const preview = { height, text, notes, missingImages: missing }
  if (!title) return preview

  const now = Date.now()
  const id = crypto.randomUUID()
  useChatStore.setState(({ chats }) => {
    const current = chats[chat.id]
    const next =
      current &&
      appendHtml(current, turnId, {
        type: "html",
        id,
        startedAt: now,
        endedAt: now,
        title,
        html,
        height,
        text,
      })
    if (!next || current === next) {
      throw new Error("The reply ended before the page could be published.")
    }
    return { chats: { ...chats, [chat.id]: next } }
  })
  return { ...preview, id, title }
}
