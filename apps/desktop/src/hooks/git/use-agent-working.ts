import { listBusy } from "@/lib/background/work"
import { useChatStore } from "@/lib/chat/store"
import { workFolder } from "@/lib/worktrees/workspace"

/**
 * Whether an agent is working in a checkout, or waiting for an answer in the
 * middle of its work, so its files can change at any moment.
 */
export function useAgentWorking(checkout: string | undefined): boolean {
  return useChatStore(
    ({ chats }) =>
      checkout !== undefined &&
      listBusy(chats).some((chat) => workFolder(chat) === checkout)
  )
}
