import { useCallback } from "react"

import {
  newChatModelChoice,
  useAgentModels,
} from "@/hooks/agents/use-agent-models"
import { usePreferences } from "@/lib/chat/preferences"
import { sendPrompt, useChatStore } from "@/lib/chat/store"
import { draftWorkspace } from "@/lib/worktrees/workspace"

interface NewPrompt {
  text: string
  /** Where its agent works. Without one, the chat has no project. */
  folder?: string
  /** The chat to send it in, like one that is still a draft. */
  chatId?: string
}

interface StartPrompt {
  /** Sends it, in a chat of its own unless one is given, and returns the chat's id. */
  start: (prompt: NewPrompt) => string | undefined
  /** Whether there is a model to send it to, or why not. */
  state: "ready" | "loading" | "noModel"
}

/**
 * Starts a new chat from anywhere, with the default model and access, and
 * stays on the page. It works where Settings says new chats do. What is written in New chat isn't touched.
 */
export function useStartPrompt(): StartPrompt {
  const agents = useAgentModels()
  const preferences = usePreferences()
  const { newChatDefault, access } = preferences
  const { model, effort } = newChatModelChoice(
    agents,
    newChatDefault,
    preferences
  )

  const start = useCallback(
    ({ text, folder, chatId = crypto.randomUUID() }: NewPrompt) => {
      if (!model) return undefined
      const { rememberModel, newChatsIn } = usePreferences.getState()
      rememberModel(model, effort)
      const chosen = useChatStore.getState().drafts[chatId]?.workspace
      sendPrompt(
        chatId,
        folder,
        {
          id: crypto.randomUUID(),
          text,
          attachments: [],
          model,
          effort,
          access,
        },
        undefined,
        draftWorkspace(folder, chosen, newChatsIn)
      )
      return chatId
    },
    [model, effort, access]
  )

  const isLoading = agents.some(({ state }) => state === "loading")
  return { start, state: model ? "ready" : isLoading ? "loading" : "noModel" }
}
