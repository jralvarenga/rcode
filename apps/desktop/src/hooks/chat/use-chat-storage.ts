import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"

const chatStorageSchema = z.object({
  historyBytes: z.number().int().nonnegative(),
  draftBytes: z.number().int().nonnegative(),
  attachmentBytes: z.number().int().nonnegative(),
})

/** Reads what this chat has saved locally, while its details are open. */
export function useChatStorage(chatId: string) {
  return useQuery({
    queryKey: ["chat-storage", chatId],
    queryFn: () => callDesktop("chat_storage", { chatId }, chatStorageSchema),
    enabled: isTauri(),
    staleTime: 5000,
    refetchInterval: 10_000,
  })
}
