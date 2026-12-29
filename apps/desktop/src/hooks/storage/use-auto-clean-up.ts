import { useNavigate } from "@tanstack/react-router"

import { useCurrentTab } from "@/hooks/chat/use-chat-tabs"
import { useStartPrompt } from "@/hooks/chat/use-start-prompt"
import { openTab } from "@/lib/chat/tabs"
import { cleanupPrompt } from "@/lib/storage/cleanup-prompt"

/**
 * Starts a chat without a project whose agent looks for what can be deleted
 * on this computer, and opens it in place of Settings.
 */
export function useAutoCleanUp() {
  const navigate = useNavigate()
  const current = useCurrentTab()
  const { start, state } = useStartPrompt()

  function cleanUp(freeSpace: string | undefined): void {
    const chatId = start({ text: cleanupPrompt(freeSpace) })
    if (!chatId) return
    openTab(chatId, current)
    // Without the search params, so Settings closes.
    void navigate({ to: "/chats/$chatId", params: { chatId } })
  }

  return { cleanUp, state }
}
