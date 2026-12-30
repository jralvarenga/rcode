// Keeps what guests see of their chats up to date (FR-RM-5), from the page
// that has the chats: the window, a browser or the engine.
import { z } from "zod"

import { openChat } from "@/lib/chat/history"
import { useChatStore } from "@/lib/chat/store"
import { callDesktop, onDesktopEvent } from "@/lib/desktop"
import {
  refreshGuestShares,
  stopGuestShare,
  useGuestShares,
} from "@/lib/guests/shares"
import { toGuestView } from "@/lib/guests/view"
import type { Conversation } from "@/models/chat"

/** How often a chat that changes is told again, at most. */
const EVERY_MS = 250

/** The chat each share last told, so an unchanged one isn't told again. */
const told = new Map<string, Conversation>()
let isDue = false
let isStarted = false

/** Whether a chat can't be shared anymore: it was archived or deleted. */
function isGone(chatId: string): boolean {
  const { chats, saved, isListed } = useChatStore.getState()
  const chat = chats[chatId] ?? saved[chatId]
  if (!chat) return isListed
  return Boolean(chat.archivedAt)
}

function tell(): void {
  isDue = false
  const { shares } = useGuestShares.getState()
  const { chats } = useChatStore.getState()
  const live = new Set(shares.map(({ shareId }) => shareId))
  for (const shareId of told.keys()) {
    if (!live.has(shareId)) told.delete(shareId)
  }
  for (const { shareId, chatId } of shares) {
    if (isGone(chatId)) {
      told.delete(shareId)
      void stopGuestShare(chatId).catch(() => undefined)
      continue
    }
    const chat = chats[chatId]
    if (!chat) {
      void openChat(chatId)?.catch(() => undefined)
      continue
    }
    if (told.get(shareId) === chat) continue
    told.set(shareId, chat)
    const { view, files } = toGuestView(chat)
    void callDesktop(
      "set_guest_view",
      { shareId, view, files },
      z.unknown()
    ).catch(() => {
      // Told again with the next change.
      told.delete(shareId)
    })
  }
}

function soon(): void {
  if (isDue) return
  isDue = true
  setTimeout(tell, EVERY_MS)
}

/** Starts telling guests what changes in their chats. */
export function startGuests(): void {
  if (isStarted) return
  isStarted = true
  useChatStore.subscribe(soon)
  useGuestShares.subscribe(() => {
    // A new link, or one Rust made again, starts from nothing.
    told.clear()
    soon()
  })
  onDesktopEvent("guests-changed", z.unknown(), () => {
    void refreshGuestShares().catch(() => undefined)
  })
  void refreshGuestShares().catch(() => undefined)
}
