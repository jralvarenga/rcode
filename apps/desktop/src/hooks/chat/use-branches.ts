import {
  type UseMutationResult,
  type UseQueryResult,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"

import {
  type Branches,
  fetchBranches,
  switchBranch,
} from "@/lib/chat/workspaces"

type BranchChange = { folder: string; name: string; create: boolean }

/** Reads a folder's branches, while they are shown, and switches between them. */
export function useBranches(
  folder: string | undefined,
  isShown: boolean
): {
  branches: UseQueryResult<Branches | null>
  change: UseMutationResult<void, unknown, BranchChange>
} {
  const client = useQueryClient()
  const branches = useQuery({
    queryKey: ["branches", folder],
    queryFn: () => fetchBranches(folder ?? ""),
    enabled: isShown && Boolean(folder) && isTauri(),
    meta: { errorTitle: "Couldn’t read the branches" },
    // Agents and terminals switch branches too.
    refetchOnWindowFocus: "always",
  })
  const change = useMutation({
    // Git can't run two switches at once, so the last pick waits its turn.
    scope: { id: "branches" },
    mutationFn: ({ folder, name, create }: BranchChange) =>
      switchBranch(folder, name, create),
    meta: { errorTitle: "Couldn’t switch the branch" },
    onSettled: async (_data, _error, { folder }) => {
      await client.invalidateQueries({ queryKey: ["branches", folder] })
      await client.invalidateQueries({
        queryKey: ["workspace-changes", folder],
      })
    },
  })
  return { branches, change }
}
