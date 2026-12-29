import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import { isElsewhere } from "@/lib/host/host"
import { isMac } from "@/lib/platform"

const moleStatusSchema = z.object({
  /** Whether the computer with the chats is a Mac. */
  supported: z.boolean(),
  installed: z.boolean(),
  /** Also when another page started it. */
  installing: z.boolean(),
  version: z.string().nullable(),
})

const STATUS_KEY = ["mole-status"]
const INSTALL_KEY = ["install-mole"]

/** Whether Mole (`mo`), the cleanup CLI for macOS, is on this computer. */
export function useMole() {
  return useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => callDesktop("mole_status", {}, moleStatusSchema),
    enabled: isTauri(),
    meta: { errorTitle: "Couldn’t look for Mole" },
    refetchInterval: ({ state }) => (state.data?.installing ? 2000 : false),
    staleTime: 10_000,
  })
}

/** Whether the computer with the chats, which can be another one, is a Mac. */
export function useIsHostMac(): boolean {
  const mole = useMole()
  return mole.data?.supported ?? (isMac && !isElsewhere())
}

/** Installs Mole. It goes on, and still shows, after Settings was closed. */
export function useInstallMole() {
  const queryClient = useQueryClient()
  const mole = useMole()
  const isMutating = useIsMutating({ mutationKey: INSTALL_KEY }) > 0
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
  return {
    install: () => mutate(),
    isInstalling: isMutating || Boolean(mole.data?.installing),
  }
}
