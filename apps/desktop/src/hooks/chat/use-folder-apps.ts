import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"

import { defaultApp } from "@/lib/chat/editors"
import { usePreferences } from "@/lib/chat/preferences"
import { callDesktop } from "@/lib/desktop"
import { isMacTauri } from "@/lib/platform"

const editorsSchema = z.array(z.object({ id: z.string(), name: z.string() }))

const systemApps = [
  { id: "files", name: isMacTauri ? "Finder" : "File manager" },
  ...(isMacTauri ? [{ id: "terminal", name: "Terminal" }] : []),
]

/** The apps a folder can open in on this computer, and the default one. */
export function useFolderApps() {
  const chosen = usePreferences((state) => state.editor)
  const { data: editors = [], isLoading } = useQuery({
    queryKey: ["workspace-editors"],
    queryFn: () => callDesktop("workspace_editors", {}, editorsSchema),
    enabled: isTauri(),
    staleTime: 60_000,
  })
  const apps = [...editors, ...systemApps]
  return { apps, app: defaultApp(apps, chosen), isLoading }
}
