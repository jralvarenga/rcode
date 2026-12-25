import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { useSyncExternalStore } from "react"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"

const changesSchema = z.object({
  base: z.string(),
  patch: z.string(),
  additions: z.number(),
  deletions: z.number(),
  truncated: z.boolean(),
})

function subscribeToWindowFocus(onChange: () => void): () => void {
  window.addEventListener("focus", onChange)
  window.addEventListener("blur", onChange)
  return () => {
    window.removeEventListener("focus", onChange)
    window.removeEventListener("blur", onChange)
  }
}

function windowHasFocus(): boolean {
  return document.hasFocus()
}

/** Reads checkout counts while open, adding the patch only for the Changes view. */
export function useWorkspaceChanges(
  folder: string | undefined,
  branch: string | null | undefined,
  pullRequestBase: string | null | undefined,
  view: "details" | "changes" | undefined
) {
  const patch = view === "changes"
  const focused = useSyncExternalStore(subscribeToWindowFocus, windowHasFocus)
  return useQuery({
    enabled: Boolean(view) && Boolean(folder) && isTauri(),
    queryKey: [
      "workspace-changes",
      folder,
      branch,
      pullRequestBase ?? null,
      patch,
    ],
    queryFn: () =>
      callDesktop(
        "workspace_changes",
        { folder, pullRequestBase: pullRequestBase ?? null, patch },
        changesSchema.nullable()
      ),
    meta: { errorTitle: "Couldn’t read the changes", reportsRefresh: true },
    refetchInterval: view && focused ? 15_000 : false,
    refetchOnWindowFocus: "always",
  })
}

export type WorkspaceChanges = z.infer<typeof changesSchema>
