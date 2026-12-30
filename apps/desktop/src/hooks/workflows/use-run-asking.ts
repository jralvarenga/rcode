import { taskStatus } from "@/lib/chat/delegates"
import { useChatStore } from "@/lib/chat/store"
import { unfinishedSteps } from "@/lib/workflows/engine"
import type { WorkflowRun } from "@/models/workflow"

/** The chat where the agent of a run asks the person something, if it does. */
export function useRunAsking(run: WorkflowRun): string | undefined {
  const chatIds =
    run.status === "running"
      ? unfinishedSteps(run).flatMap(({ state }) => state.chatId ?? [])
      : []
  return useChatStore(({ chats }) =>
    chatIds.find((id) => {
      const chat = chats[id]
      return chat !== undefined && taskStatus(chat) === "waiting"
    })
  )
}
