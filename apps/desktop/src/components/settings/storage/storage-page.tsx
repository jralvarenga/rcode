import { Skeleton } from "@repo/ui/components/skeleton"
import { isTauri } from "@tauri-apps/api/core"

import { DiskVolume } from "@/components/settings/storage/disk-volume"
import { StorageItems } from "@/components/settings/storage/storage-items"
import { useDiskSpace } from "@/hooks/storage/use-disk-space"

/** How full the disk is, and what rcode keeps on it, with ways to free some. */
export function StoragePage() {
  const disk = useDiskSpace()
  const volumes = disk.data?.volumes ?? []

  if (!isTauri()) {
    return (
      <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
        Storage only works in the desktop app.
      </p>
    )
  }

  return (
    <div className="flex max-w-xl flex-col gap-8">
      <section className="flex flex-col gap-4">
        <header className="flex flex-col gap-1">
          <h3 className="text-base font-medium">Disk</h3>
          <p className="text-muted-foreground">
            Agents fail once the disk they work on is full. rcode warns in the
            sidebar before that happens.
          </p>
        </header>
        {disk.isPending ? (
          <Skeleton className="h-12 rounded-xl" />
        ) : volumes.length ? (
          volumes.map((volume, index) => (
            <DiskVolume
              // Volumes have no id, and their order stays put.
              // biome-ignore lint/suspicious/noArrayIndexKey: see above
              key={index}
              previous={disk.data?.level ?? "ok"}
              volume={volume}
            />
          ))
        ) : (
          <p className="text-muted-foreground" role="status">
            Disk space isn’t available right now.
          </p>
        )}
      </section>
      <StorageItems />
    </div>
  )
}
