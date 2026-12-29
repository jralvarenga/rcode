// Guest links of chats (FR-RM-5), as the person sees them. Rust keeps the
// links and what guests send; nothing of a guest's reaches an agent unless
// `sendGuestMessage` runs, which only a click does.
import { z } from "zod"
import { create } from "zustand"
import { openChat } from "@/lib/chat/history"
import { resolveEffort } from "@/lib/chat/options"
import { sendPrompt, useChatStore } from "@/lib/chat/store"
import { callDesktop } from "@/lib/desktop"
import type { ChatAttachment, Prompt } from "@/models/chat"
import {
  type GuestLink,
  guestLinkSchema,
  type SentMessage,
  type SharedChat,
  sentMessageSchema,
  sharedChatSchema,
} from "@/models/guest"

type GuestShares = {
  /** Every chat that has a link, with what its guest sent. */
  shares: SharedChat[]
  isLoaded: boolean
}

export const useGuestShares = create<GuestShares>()(() => ({
  shares: [],
  isLoaded: false,
}))

/** Reads the links again from Rust. */
export async function refreshGuestShares(): Promise<void> {
  const shares = await callDesktop(
    "guest_shares",
    {},
    z.array(sharedChatSchema)
  )
  useGuestShares.setState({ shares, isLoaded: true })
}

/** The link of a chat, when it has one. */
export function shareOf(
  shares: readonly SharedChat[],
  chatId: string
): SharedChat | undefined {
  return shares.find((share) => share.chatId === chatId)
}

/** Makes a link for a chat, which ends the one it had. */
export async function createGuestShare(
  chatId: string,
  title: string
): Promise<GuestLink> {
  const link = await callDesktop(
    "create_guest_share",
    { chatId, title },
    guestLinkSchema
  )
  await refreshGuestShares().catch(() => undefined)
  return link
}

/** Ends a chat's link at once, and what its guest sent with it. */
export async function stopGuestShare(chatId: string): Promise<void> {
  await callDesktop("stop_guest_share", { chatId }, z.unknown())
  useGuestShares.setState(({ shares }) => ({
    shares: shares.filter((share) => share.chatId !== chatId),
  }))
}

/** Drops a guest's message without sending it. */
export async function dismissGuestMessage(
  shareId: string,
  messageId: string
): Promise<void> {
  await callDesktop(
    "dismiss_guest_message",
    { shareId, messageId },
    z.unknown()
  )
  await refreshGuestShares().catch(() => undefined)
}

function attachmentsOf(sent: SentMessage): ChatAttachment[] {
  return sent.files.map((file) => ({
    id: crypto.randomUUID(),
    chatId: sent.chatId,
    name: file.name,
    size: file.size,
    // Only what its bytes say is an image is shown as one.
    type: file.isImage ? file.mime : "application/octet-stream",
    kind: file.isImage ? "image" : "file",
    saved: file.saved,
  }))
}

/**
 * Sends a guest's message in its chat, as the person's click asked, with the
 * chat's own model, effort and access. It goes after what the agent is doing.
 */
export async function sendGuestMessage(
  shareId: string,
  messageId: string
): Promise<void> {
  const share = useGuestShares
    .getState()
    .shares.find((known) => known.shareId === shareId)
  if (!share) throw new Error("This chat isn’t shared anymore.")
  await openChat(share.chatId)
  const chat = useChatStore.getState().chats[share.chatId]
  const last = chat?.turns.findLast(({ prompt }) => prompt)?.prompt
  if (!chat || !last) {
    throw new Error("Send a message in this chat first, then try again.")
  }
  const sent = await callDesktop(
    "send_guest_message",
    { shareId, messageId },
    sentMessageSchema
  )
  const draft = useChatStore.getState().drafts[share.chatId]
  const { model, effort } = draft?.model ? draft : last
  const prompt: Prompt = {
    id: crypto.randomUUID(),
    text: sent.text,
    attachments: attachmentsOf(sent),
    model: model ?? last.model,
    effort: resolveEffort(model ?? last.model, effort),
    access: last.access,
    guest: { name: sent.guestName, shareId },
  }
  sendPrompt(share.chatId, chat.folder, prompt, "queue")
  await refreshGuestShares().catch(() => undefined)
}
