import { useQuery, useQueryClient } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { useMemo } from "react"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import { useProjectStore } from "@/lib/projects/store"
import { type DiskSpace, summarizeDisk, volumeSchema } from "@/lib/storage/disk"

/**
 * How full the disks under rcode's data and the projects' folders are, read
 * every half minute and when the window comes back.
 */
export function useDiskSpace() {
  const queryClient = useQueryClient()
  const projects = useProjectStore((state) => state.projects)
  const folders = useMemo(
    () => [...new Set(projects.flatMap(({ folders }) => folders))].sort(),
    [projects]
  )
  const queryKey = ["disk-space", folders]

  return useQuery({
    queryKey,
    queryFn: async () => {
      const volumes = await callDesktop(
        "disk_space",
        { folders },
        z.array(volumeSchema)
      )
      // The last level decides when it ends, so it doesn't flicker.
      const previous = queryClient.getQueryData<DiskSpace>(queryKey)?.level
      return summarizeDisk(previous ?? "ok", volumes)
    },
    enabled: isTauri(),
    refetchInterval: 30_000,
    staleTime: 10_000,
  })
}
