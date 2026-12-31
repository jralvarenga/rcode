import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import { whileFocused } from "@/lib/on-screen"

const bytes = z.number().int().nonnegative()

const storageUsageSchema = z.object({
  historyBytes: bytes,
  reclaimableBytes: bytes,
  attachmentBytes: bytes,
  chatFolderBytes: bytes,
  cacheBytes: bytes,
})

export type StorageUsage = z.infer<typeof storageUsageSchema>

/** Everything rcode keeps, added up. */
export function totalUsage(usage: StorageUsage): number {
  return (
    usage.historyBytes +
    usage.attachmentBytes +
    usage.chatFolderBytes +
    usage.cacheBytes
  )
}

export type StorageTarget = "caches" | "history"

/** What rcode keeps in its data folder, while Settings → Storage is open. */
export function useStorageUsage() {
  return useQuery({
    queryKey: ["storage-usage"],
    queryFn: () => callDesktop("storage_usage", {}, storageUsageSchema),
    enabled: isTauri(),
    // Chat folders can hold whole dependency trees, so this walks them rarely.
    refetchInterval: whileFocused(30_000),
    staleTime: 10_000,
  })
}

/** Clears caches or compacts chat history, then reads the space again. */
export function useClearStorage() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (target: StorageTarget) =>
      callDesktop("clear_storage", { target }, z.null()),
    onSettled: () => refreshStorage(queryClient),
  })
}

export function refreshStorage(
  queryClient: ReturnType<typeof useQueryClient>
): void {
  void queryClient.invalidateQueries({ queryKey: ["storage-usage"] })
  void queryClient.invalidateQueries({ queryKey: ["disk-space"] })
}
