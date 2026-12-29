import { type UseQueryResult, useQuery } from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"

const FOUND_FRESH_FOR_MS = 6 * 60 * 60_000
const MISSING_FRESH_FOR_MS = 10 * 60_000

const iconSchema = z.string().startsWith("data:image/").nullable()

interface Params {
  /** The site to ask, or nothing when it doesn't need to be. */
  site: string | undefined
  /** The server of rcode's it is, which can also be asked for its own icon. */
  own?: { name: string; isEnabled: boolean; isSignedIn: boolean }
}

/**
 * The icon a server shows, as a data URL, or `null` when it has none. It only
 * decorates its row, so a failure isn't told.
 */
export function useServerIcon({
  site,
  own,
}: Params): UseQueryResult<string | null> {
  return useQuery({
    queryKey: ["mcp-icon", site, own?.name, own?.isEnabled, own?.isSignedIn],
    queryFn: () =>
      own
        ? callDesktop("mcp_server_icon", { name: own.name }, iconSchema)
        : callDesktop("mcp_site_icon", { address: site }, iconSchema),
    enabled: site !== undefined && isTauri(),
    gcTime: FOUND_FRESH_FOR_MS,
    retry: false,
    staleTime: ({ state }) =>
      state.data ? FOUND_FRESH_FOR_MS : MISSING_FRESH_FOR_MS,
  })
}
