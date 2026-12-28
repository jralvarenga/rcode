import { create } from "zustand"
import { createJSONStorage, persist } from "zustand/middleware"

import { sharedStorage } from "@/lib/host/shared-storage"
import type { ToldConflicts } from "@/lib/pull-requests/conflicts"

const KEPT = 200

/** Kept on this computer, so a restart doesn't say it again. */
export const useToldConflicts = create<{ told: ToldConflicts }>()(
  persist((): { told: ToldConflicts } => ({ told: {} }), {
    name: "rcode-told-conflicts",
    storage: createJSONStorage(() => sharedStorage),
  })
)

export function markTold(url: string, headSha: string): void {
  const key = url.toLowerCase()
  useToldConflicts.setState(({ told }) => {
    const { [key]: _, ...others } = told
    return {
      told: Object.fromEntries([
        [key, headSha],
        ...Object.entries(others).slice(0, KEPT - 1),
      ]),
    }
  })
}
