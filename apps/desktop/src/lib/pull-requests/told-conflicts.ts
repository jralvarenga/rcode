import { create } from "zustand"
import { persist } from "zustand/middleware"

import type { ToldConflicts } from "@/lib/pull-requests/conflicts"

const KEPT = 200

/** Kept on this computer, so a restart doesn't say it again. */
export const useToldConflicts = create<{ told: ToldConflicts }>()(
  persist((): { told: ToldConflicts } => ({ told: {} }), {
    name: "rcode-told-conflicts",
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
