import { toast } from "@repo/ui/components/toast"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import {
  clearSignIns,
  fetchImportSites,
  fetchImportSources,
  importCookies,
} from "@/lib/browser/import"
import { isDesktopApp } from "@/lib/platform"

const SOURCES = "browser-import-sources"
const SITES = "browser-import-sites"

/** The browsers on this computer cookies can be imported from. */
export function useImportSources() {
  return useQuery({
    queryKey: [SOURCES],
    queryFn: fetchImportSources,
    enabled: isDesktopApp,
    // A browser that was quit or got a profile shows the next time.
    staleTime: 0,
    meta: { errorTitle: "Couldn’t look for browsers" },
  })
}

/** The sites a profile has cookies for. Read again each time it's chosen. */
export function useImportSites(source: string, profile: string | undefined) {
  return useQuery({
    queryKey: [SITES, source, profile],
    queryFn: () => fetchImportSites(source, profile ?? ""),
    enabled: isDesktopApp && Boolean(profile),
    gcTime: 0,
    staleTime: 0,
    retry: false,
    meta: { errorTitle: "Couldn’t read that profile’s sites" },
  })
}

type ImportInput = { source: string; profile: string; sites: string[] }

export function useImportCookies() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ source, profile, sites }: ImportInput) =>
      importCookies(source, profile, sites),
    meta: { errorTitle: "Couldn’t import the cookies" },
    onSettled: () => client.invalidateQueries({ queryKey: [SOURCES] }),
  })
}

export function useClearSignIns() {
  return useMutation({
    mutationFn: clearSignIns,
    meta: { errorTitle: "Couldn’t clear the browser’s sign-ins" },
    onSuccess: () => {
      toast.success("The built-in browser is signed out of every site")
    },
  })
}
