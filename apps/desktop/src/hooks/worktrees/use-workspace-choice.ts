import { useMemo } from "react"

import { useProjectSettings } from "@/hooks/projects/use-project-settings"
import { changeDraft } from "@/lib/chat/drafts"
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
  const { newChatsIn } = useProjectSettings(folder).values
  const workspace = useMemo(
    () => draftWorkspace(folder, chosen, newChatsIn),
    [folder, chosen, newChatsIn]
  )
  return {
    workspace,
    choose: (next) => changeDraft(chatId, { folder, workspace: next }),
  }
}
