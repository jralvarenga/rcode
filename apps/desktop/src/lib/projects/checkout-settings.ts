import { useChatStore } from "@/lib/chat/store"
import { type ResolvedSettings, settingsFor } from "@/lib/projects/settings"

/**
 * The settings for a checkout: its project's, also when it's a chat's
 * worktree, which isn't one of the project's folders.
 */
export function settingsForCheckout(checkout: string): ResolvedSettings {
  const { chats, saved } = useChatStore.getState()
  const chat = [...Object.values(chats), ...Object.values(saved)].find(
    ({ worktree }) => worktree === checkout
  )
  return settingsFor(chat?.folder ?? checkout)
}
