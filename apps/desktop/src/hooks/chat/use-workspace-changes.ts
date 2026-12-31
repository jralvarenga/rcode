import { useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import { CHECKOUT_READ_MS } from "@/lib/git/checkout-reads"
import { whileFocused } from "@/lib/on-screen"

const changesSchema = z.object({
  base: z.string(),
  patch: z.string(),
  additions: z.number(),
  deletions: z.number(),
  truncated: z.boolean(),
})

/**
 * Reads checkout counts while open, adding the patch only for the Changes
 * view. It walks the whole checkout, so it's read when the view opens, on
 * focus, when a reply ends, shortly after an agent edits or runs something,
 * after rcode's own git actions, and otherwise every minute while focused.
 */
export function useWorkspaceChanges(
  folder: string | undefined,
  branch: string | null | undefined,
  pullRequestBase: string | null | undefined,
  view: "details" | "changes" | undefined
) {
  const patch = view === "changes"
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
    refetchInterval: whileFocused(CHECKOUT_READ_MS),
    refetchOnWindowFocus: "always",
  })
}

export type WorkspaceChanges = z.infer<typeof changesSchema>
