import { useNavigate } from "@tanstack/react-router"

import { startNewChat } from "@/lib/chat/drafts"
import { usePreferences } from "@/lib/chat/preferences"

/** Opens an empty chat that works in a folder. */
export function useStartChat(): (folder: string | undefined) => Promise<void> {
  const navigate = useNavigate()
  const chooseFolder = usePreferences((state) => state.chooseFolder)
  return (folder) => {
    chooseFolder(folder)
    startNewChat()
    return navigate({ to: "/new", search: (search) => search })
  }
}
