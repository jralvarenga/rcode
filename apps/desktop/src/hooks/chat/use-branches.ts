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

type BranchChange = { name: string; create: boolean }

/** Reads a folder's branches and switches between them. */
export function useBranches(folder: string | undefined): {
  branches: UseQueryResult<Branches | null>
  change: UseMutationResult<void, unknown, BranchChange>
} {
  const client = useQueryClient()
  const queryKey = ["branches", folder]
  const branches = useQuery({
    queryKey,
    queryFn: () => fetchBranches(folder ?? ""),
    enabled: Boolean(folder) && isTauri(),
    // Agents and terminals switch branches too.
    refetchOnWindowFocus: "always",
  })
  const change = useMutation({
    mutationFn: ({ name, create }: BranchChange) =>
      switchBranch(folder ?? "", name, create),
    onSettled: () => client.invalidateQueries({ queryKey }),
  })
  return { branches, change }
}
