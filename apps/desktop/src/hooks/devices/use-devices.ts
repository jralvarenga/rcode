import { useQuery } from "@tanstack/react-query"

import { listDevices } from "@/lib/devices/commands"
import { isDesktopApp } from "@/lib/platform"
import type { Platform } from "@/models/device"

export function useDevices(platform: Platform) {
  return useQuery({
    queryKey: ["devices", platform],
    queryFn: () => listDevices(platform),
    enabled: isDesktopApp,
    retry: false,
    refetchInterval: 4000,
  })
}
