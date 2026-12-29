import { focusManager } from "@tanstack/react-query"

import { listChats, listOpenChat } from "@/lib/chat/list"
import { wakeChats } from "@/lib/chat/organize"
import { type SnoozeState, wakesUp } from "@/lib/chat/snooze"
import { useChatStore } from "@/lib/chat/store"
import type { Conversation } from "@/models/chat"

const EVERY_MS = 15_000

/**
 * Brings snoozed chats back when their time comes, and earlier when their agent
 * needs an answer or stops working. A time that passed while rcode was closed
 * or the computer slept is found at the first look. Returns how to stop.
 */
export function startSnoozeWakes(): () => void {
  const lookAtTimes = () => {
    const now = Date.now()
    const due = listChats().filter(
      (chat) => !chat.archivedAt && wakesUp(chat, undefined, now)
    )
    if (due.length) wakeChats(due.map(({ id }) => id))
  }
  lookAtTimes()
  const timer = setInterval(lookAtTimes, EVERY_MS)
  const stopWatching = useChatStore.subscribe((state, before) => {
    if (state.chats === before.chats) return
    const now = Date.now()
    const woken = Object.values<Conversation>(state.chats).filter((chat) => {
      if (!chat.snoozedUntil) return false
      const last = before.chats[chat.id]
      return wakesUp(readState(chat), last && readState(last), now)
    })
    if (woken.length) wakeChats(woken.map(({ id }) => id))
  })
  const stopFocus = focusManager.subscribe((isFocused) => {
    if (isFocused) lookAtTimes()
  })
  return () => {
    clearInterval(timer)
    stopWatching()
    stopFocus()
  }
}

function readState(chat: Conversation): SnoozeState {
  const { snoozedUntil, activity } = listOpenChat(chat)
  return { snoozedUntil, activity }
}
