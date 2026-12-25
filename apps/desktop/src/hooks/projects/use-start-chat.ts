import { useNavigate } from "@tanstack/react-router"

import { changeDraft, startNewChat } from "@/lib/chat/drafts"
import { usePreferences } from "@/lib/chat/preferences"
import { useChatStore } from "@/lib/chat/store"
import type { Workspace } from "@/models/chat"

/** Opens an empty chat that works in a folder, or in a checkout of it. */
export function useStartChat(): (
  folder: string | undefined,
  workspace?: Workspace
) => Promise<void> {
  const navigate = useNavigate()
  const chooseFolder = usePreferences((state) => state.chooseFolder)
  return (folder, workspace) => {
    chooseFolder(folder)
    startNewChat()
    if (workspace) {
      changeDraft(useChatStore.getState().draftId, { folder, workspace })
    }
    return navigate({ to: "/new", search: (search) => search })
  }
}
