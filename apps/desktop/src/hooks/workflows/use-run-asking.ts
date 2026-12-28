import { taskStatus } from "@/lib/chat/delegates"
import { useChatStore } from "@/lib/chat/store"
import { currentStep } from "@/lib/workflows/engine"
import type { WorkflowRun } from "@/models/workflow"

/** The chat where the agent of a run asks the person something, if it does. */
export function useRunAsking(run: WorkflowRun): string | undefined {
  const chatId =
    run.status === "running" ? currentStep(run)?.state.chatId : undefined
  const isAsking = useChatStore(({ chats }) => {
    const chat = chatId ? chats[chatId] : undefined
    return chat !== undefined && taskStatus(chat) === "waiting"
  })
  return isAsking ? chatId : undefined
}
