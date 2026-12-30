import { toast } from "@repo/ui/components/toast"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import {
  clearSignIns,
  fetchImportIcons,
  fetchImportSites,
  fetchImportSources,
  importCookies,
} from "@/lib/browser/import"
import { useHost } from "@/lib/host/host"
import { isDesktopApp } from "@/lib/platform"

const SOURCES = "browser-import-sources"
const ICONS = "browser-import-icons"
const SITES = "browser-import-sites"

/**
 * Whether this app runs the built-in browser itself. With a server, or with
 * another computer's chats open, it runs there and can't be given cookies.
 */
export function useOwnsBrowser(): boolean {
  return useHost(({ status }) => isDesktopApp && status === "app")
}

/** The browsers on this computer cookies can be imported from. */
export function useImportSources() {
  return useQuery({
    queryKey: [SOURCES],
    queryFn: fetchImportSources,
    enabled: useOwnsBrowser(),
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

/** The icons of a profile's sites, once those are read. */
export function useImportIcons(
  source: string,
  profile: string | undefined,
  sites: readonly string[]
) {
  return useQuery({
    queryKey: [ICONS, source, profile, sites],
    queryFn: () => fetchImportIcons(source, profile ?? "", sites),
    enabled: isDesktopApp && Boolean(profile) && sites.length > 0,
    gcTime: 0,
    retry: false,
    meta: { errorTitle: "Couldn’t read the sites’ icons" },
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
