import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import { isMac } from "@/lib/platform"

const moleStatusSchema = z.object({
  installed: z.boolean(),
  version: z.string().nullable(),
})

const STATUS_KEY = ["mole-status"]
const INSTALL_KEY = ["install-mole"]

/** Whether Mole (`mo`), the cleanup CLI for macOS, is on this computer. */
export function useMole() {
  return useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => callDesktop("mole_status", {}, moleStatusSchema),
    enabled: isTauri() && isMac,
    meta: { errorTitle: "Couldn’t look for Mole" },
    staleTime: 10_000,
  })
}

/** Installs Mole. It goes on, and still shows, after Settings was closed. */
export function useInstallMole() {
  const queryClient = useQueryClient()
  const isInstalling = useIsMutating({ mutationKey: INSTALL_KEY }) > 0
  const { mutate } = useMutation({
    mutationKey: INSTALL_KEY,
    mutationFn: () => callDesktop("install_mole", {}, moleStatusSchema),
    meta: { errorTitle: "Couldn’t install Mole" },
    onSuccess: async (status) => {
      // A look from before the install would say it's still missing.
      await queryClient.cancelQueries({ queryKey: STATUS_KEY })
      queryClient.setQueryData(STATUS_KEY, status)
    },
  })
  return { install: () => mutate(), isInstalling }
}
