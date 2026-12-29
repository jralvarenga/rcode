import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"

import { useWorkspace } from "@/contexts/chat/workspace-context"
import { videoFile } from "@/lib/agents/session"
import { otherFolders } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"

/** The address a reply's video plays from, once it's found on this computer. */
export function useVideoFile(src: string) {
  const workspace = useWorkspace()
  const projects = useProjectStore((state) => state.projects)
  const others = otherFolders(projects, workspace?.projectFolder)
  const chatId = workspace?.folderChatId ?? workspace?.chatId
  return useQuery({
    queryKey: ["video-file", chatId, workspace?.folder, others, src],
    queryFn: () => videoFile(chatId ?? "", workspace?.folder, others, src),
    enabled: Boolean(workspace) && isTauri(),
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  })
}
