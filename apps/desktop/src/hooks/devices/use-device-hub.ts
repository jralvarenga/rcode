import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import { readHub } from "@/lib/devices/commands"

export const hubOptions = queryOptions({
  queryKey: ["device-hub"],
  queryFn: readHub,
  staleTime: Number.POSITIVE_INFINITY,
})

/** Whether live devices are set up on this computer. */
export function useDeviceHub() {
  return useQuery({ ...hubOptions, enabled: isTauri() })
}

/** Downloads what live devices need. Every place that offers it shares it. */
export function useInstallHub() {
  const queryClient = useQueryClient()
  const { data } = useQuery({
    queryKey: ["device-hub-installing"],
    queryFn: () => false,
    initialData: false,
    staleTime: Number.POSITIVE_INFINITY,
  })
  const install = useMutation({
    mutationFn: () => callDesktop("install_device_hub", {}, z.null()),
    meta: { errorTitle: "Couldn’t set up live devices" },
    onMutate: () => queryClient.setQueryData(["device-hub-installing"], true),
    onSettled: async () => {
      queryClient.setQueryData(["device-hub-installing"], false)
      await queryClient.invalidateQueries({ queryKey: hubOptions.queryKey })
    },
  })
  return { isInstalling: data, install: () => install.mutate() }
}
