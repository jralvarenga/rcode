import { useQuery, useQueryClient } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { useMemo } from "react"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import { whileFocused } from "@/lib/on-screen"
import { useProjectStore } from "@/lib/projects/store"
import { type DiskSpace, summarizeDisk, volumeSchema } from "@/lib/storage/disk"

/** How often it's read while another app is in front. */
const AWAY_MS = 5 * 60_000

/**
 * How full the disks under rcode's data and the projects' folders are, read
 * every half minute while a window of rcode's has the focus, every five
 * minutes otherwise, since the warning that a disk is full needs it too, and
 * when the window comes back.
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
    refetchInterval: whileFocused(30_000, AWAY_MS),
    staleTime: 10_000,
  })
}
