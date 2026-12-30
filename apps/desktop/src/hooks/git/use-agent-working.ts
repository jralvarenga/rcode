import { useChatStore } from "@/lib/chat/store"
import { isAgentWorking } from "@/lib/git/agent-working"

/** Whether an agent is working in a checkout, kept up to date. */
export function useAgentWorking(checkout: string | undefined): boolean {
  return useChatStore(
    ({ chats }) => checkout !== undefined && isAgentWorking(checkout, chats)
  )
}
