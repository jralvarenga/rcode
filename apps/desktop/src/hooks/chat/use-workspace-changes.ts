import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"

const changesSchema = z.object({
  base: z.string(),
  patch: z.string(),
  additions: z.number(),
  deletions: z.number(),
  truncated: z.boolean(),
})

export function useWorkspaceChanges(
  folder: string | undefined,
  branch: string | null | undefined,
  pullRequestBase: string | null | undefined,
  open: boolean
) {
  return useQuery({
    enabled: open && Boolean(folder) && isTauri(),
    queryKey: ["workspace-changes", folder, branch, pullRequestBase ?? null],
    queryFn: () =>
      callDesktop(
        "workspace_changes",
        { folder, pullRequestBase: pullRequestBase ?? null },
        changesSchema.nullable()
      ),
    refetchInterval: open ? 5000 : false,
  })
}

export type WorkspaceChanges = z.infer<typeof changesSchema>
