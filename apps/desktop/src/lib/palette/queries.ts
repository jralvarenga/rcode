import { keepPreviousData, queryOptions } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"

import { callDesktop } from "@/lib/desktop"
import {
  chatPreviewSchema,
  messageMatchesSchema,
} from "@/models/message-search"

/** The most chats a search of messages lists. */
const LIMIT = 50
const FRESH_FOR_MS = 5000
const KEEP_MS = 60_000

/** The chats where something was said, with the last answer until the next. */
export function messageSearchOptions(query: string) {
  return queryOptions({
    queryKey: ["message-search", query],
    queryFn: () =>
      callDesktop(
        "search_messages",
        { query, limit: LIMIT },
        messageMatchesSchema
      ),
    enabled: isTauri() && query.length > 0,
    placeholderData: keepPreviousData,
    staleTime: FRESH_FOR_MS,
    gcTime: KEEP_MS,
    meta: { errorTitle: "Couldn’t search your messages" },
  })
}

/** What was asked and answered in a turn of a chat, the last by default. */
export function chatPreviewOptions(chatId: string, turnId?: string) {
  return queryOptions({
    queryKey: ["chat-preview", chatId, turnId],
    queryFn: () =>
      callDesktop("chat_preview", { chatId, turnId }, chatPreviewSchema),
    enabled: isTauri(),
    staleTime: FRESH_FOR_MS,
    gcTime: KEEP_MS,
    meta: { errorTitle: "Couldn’t preview the chat" },
  })
}
