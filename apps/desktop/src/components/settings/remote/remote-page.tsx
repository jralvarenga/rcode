import { Skeleton } from "@repo/ui/components/skeleton"
import { isTauri } from "@tauri-apps/api/core"

import { LoadFailed } from "@/components/load-failed"
import { PairedDevices } from "@/components/settings/remote/paired-devices"
import { RemoteToggle } from "@/components/settings/remote/remote-toggle"
import { useRemoteStatus } from "@/hooks/remote/use-remote"

/** Lets T3 Code's apps on other devices use this rcode (FR-RM-1). */
export function RemotePage() {
  const { data: status, isError, refetch } = useRemoteStatus()

  if (!isTauri()) {
    return (
      <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
        Remote access only works in the desktop app.
      </p>
    )
  }
  if (!status) {
    return isError ? (
      <LoadFailed refetch={refetch} title="Couldn’t read remote access">
        Remote access isn’t available right now.
      </LoadFailed>
    ) : (
      <Skeleton className="h-16 max-w-xl rounded-xl" />
    )
  }
  return (
    <div className="flex max-w-xl flex-col gap-8">
      <RemoteToggle status={status} />
      {(status.isEnabled || status.devices.length > 0) && (
        <PairedDevices status={status} />
      )}
    </div>
  )
}
