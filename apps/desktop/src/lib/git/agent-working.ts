import { listBusy } from "@/lib/background/work"
import { useChatStore } from "@/lib/chat/store"
import { workFolder } from "@/lib/worktrees/workspace"

type Chats = Parameters<typeof listBusy>[0]

/**
 * Whether an agent is working in a checkout, or waiting for an answer in the
 * middle of its work, so its files can change at any moment.
 */
export function isAgentWorking(
  checkout: string,
  chats: Chats = useChatStore.getState().chats
): boolean {
  return listBusy(chats).some((chat) => workFolder(chat) === checkout)
}
