import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"

import { useWorkspace } from "@/contexts/chat/workspace-context"
import { findFile } from "@/lib/agents/session"
import { parseFileMention } from "@/lib/chat/sources"
import { otherFolders } from "@/lib/projects/projects"
import { useProjectStore } from "@/lib/projects/store"

/** The file that inline code names, once it's known to be in the chat's folders. */
export function useMentionedFile(
  code: string
): { path: string; line: number | undefined } | undefined {
  const workspace = useWorkspace()
  const projects = useProjectStore((state) => state.projects)
  const mention = workspace && parseFileMention(code)
  const others = otherFolders(projects, workspace?.projectFolder)
  const { data } = useQuery({
    queryKey: [
      "mentioned-file",
      workspace?.chatId,
      workspace?.folder,
      others,
      mention?.path,
    ],
    queryFn: () =>
      findFile(
        workspace?.chatId ?? "",
        workspace?.folder,
        others,
        mention?.path ?? ""
      ),
    enabled: Boolean(mention) && isTauri(),
    staleTime: 60_000,
  })
  return data ? { path: data, line: mention?.line } : undefined
}
