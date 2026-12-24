import { create } from "zustand"
import { persist } from "zustand/middleware"

import type { DiskDismissal } from "@/lib/storage/disk"

interface DiskWarningStore {
  dismissal: DiskDismissal | null
}

/** A dismissed disk warning, kept on this computer across launches. */
export const useDiskWarningStore = create<DiskWarningStore>()(
  persist((): DiskWarningStore => ({ dismissal: null }), {
    name: "rcode-disk-warning",
  })
)

export function setDiskDismissal(dismissal: DiskDismissal | null): void {
  useDiskWarningStore.setState({ dismissal })
}
