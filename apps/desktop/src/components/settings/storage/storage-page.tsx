import { Skeleton } from "@repo/ui/components/skeleton"
import { isTauri } from "@tauri-apps/api/core"

import { CleanUp } from "@/components/settings/storage/clean-up"
import { DeleteOldSteps } from "@/components/settings/storage/delete-old-steps"
import { DiskMap } from "@/components/settings/storage/disk-map"
import { DiskVolume } from "@/components/settings/storage/disk-volume"
import { StorageItems } from "@/components/settings/storage/storage-items"
import { useDiskSpace } from "@/hooks/storage/use-disk-space"
import { useIsHostMac } from "@/hooks/storage/use-mole"
import { totalUsage, useStorageUsage } from "@/hooks/storage/use-storage-usage"
import { formatBytes } from "@/lib/storage/disk"

/** How full the disk is, what rcode keeps on it, and ways to free some. */
export function StoragePage() {
  const disk = useDiskSpace()
  const usage = useStorageUsage()
  const isHostMac = useIsHostMac()
  const volumes = disk.data?.volumes ?? []
  const previous = disk.data?.level ?? "ok"
  const main = volumes.find(({ hasData }) => hasData)
  const others = volumes.filter(({ hasData }) => !hasData)

  if (!isTauri()) {
    return (
      <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
        Storage only works in the desktop app.
      </p>
    )
  }

  return (
    <div className="flex max-w-xl flex-col gap-10">
      <section aria-label="Disk" className="flex flex-col gap-6">
        {disk.isPending ? (
          <Skeleton className="h-36 rounded-xl" />
        ) : volumes.length ? (
          <>
            {main && (
              <DiskMap
                ownBytes={usage.data && totalUsage(usage.data)}
                previous={previous}
                volume={main}
              />
            )}
            {others.map((volume, index) => (
              <DiskVolume
                // Volumes have no id, and their order stays put.
                // biome-ignore lint/suspicious/noArrayIndexKey: see above
                key={index}
                previous={previous}
                volume={volume}
              />
            ))}
          </>
        ) : (
          <p className="text-muted-foreground" role="status">
            Disk space isn’t available right now.
          </p>
        )}
      </section>
      {isHostMac && <CleanUp freeSpace={main && formatBytes(main.freeBytes)} />}
      <StorageItems />
      <DeleteOldSteps />
    </div>
  )
}
