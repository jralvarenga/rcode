import {
  keepPreviousData,
  type UseQueryResult,
  useQuery,
} from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"

import { invoke } from "@/lib/host/host"
import { usageWindow } from "@/lib/usage/aggregate"
import type { Period } from "@/lib/usage/preferences"
import { type UsageReport, usageReportSchema } from "@/models/usage/report"

/** Reads the selected usage window from the desktop process. */
export function useTokenUsage(
  period: Period,
  enabled: boolean
): UseQueryResult<UsageReport> {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return useQuery({
    queryKey: ["token-usage", period, timeZone],
    queryFn: async () => {
      if (!isTauri())
        throw new Error("Local usage is available in the desktop app.")
      return usageReportSchema.parse(
        await invoke("token_usage", { window: usageWindow(period) })
      )
    },
    enabled,
    meta: { errorTitle: "Couldn’t read your usage", reportsRefresh: true },
    // Keeps the last period on screen until the next one arrives.
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    retry: false,
  })
}
