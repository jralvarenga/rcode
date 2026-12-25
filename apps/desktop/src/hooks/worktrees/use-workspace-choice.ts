import { useMemo } from "react"

import { changeDraft } from "@/lib/chat/drafts"
import { usePreferences } from "@/lib/chat/preferences"
import { useChatStore } from "@/lib/chat/store"
import { draftWorkspace } from "@/lib/worktrees/workspace"
import type { Workspace } from "@/models/chat"

interface WorkspaceChoice {
  workspace: Workspace
  choose: (workspace: Workspace) => void
}

/** Which checkout a new chat will work in, and changes it. */
export function useWorkspaceChoice(
  chatId: string,
  folder: string | undefined
): WorkspaceChoice {
  const chosen = useChatStore(({ drafts }) => drafts[chatId]?.workspace)
  const newChatsIn = usePreferences((state) => state.newChatsIn)
  const workspace = useMemo(
    () => draftWorkspace(folder, chosen, newChatsIn),
    [folder, chosen, newChatsIn]
  )
  return {
    workspace,
    choose: (next) => changeDraft(chatId, { folder, workspace: next }),
  }
}
