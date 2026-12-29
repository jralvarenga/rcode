import {
  type UseMutationResult,
  type UseQueryResult,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { useEffect } from "react"
import { z } from "zod"

import { callDesktop, onDesktopEvent } from "@/lib/desktop"
import {
  type RemotePairing,
  type RemoteStatus,
  remotePairingSchema,
  remoteStatusSchema,
} from "@/models/remote"

const queryKey = ["remote-status"]

/** Whether other devices can connect, where, and which ones are paired. */
export function useRemoteStatus(): UseQueryResult<RemoteStatus> {
  const client = useQueryClient()

  useEffect(() => {
    if (!isTauri()) return
    const { stop } = onDesktopEvent(
      "remote-changed",
      z.unknown(),
      () => void client.invalidateQueries({ queryKey })
    )
    return stop
  }, [client])

  return useQuery({
    queryKey,
    queryFn: () => callDesktop("remote_status", {}, remoteStatusSchema),
    enabled: isTauri(),
    meta: { errorTitle: "Couldn’t read remote access" },
  })
}

/** Starts or stops listening for other devices. */
export function useEnableRemote(): UseMutationResult<
  RemoteStatus,
  Error,
  boolean
> {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (isEnabled: boolean) =>
      callDesktop("set_remote_enabled", { isEnabled }, remoteStatusSchema),
    meta: { errorTitle: "Couldn’t change remote access" },
    onSuccess: (status) => client.setQueryData(queryKey, status),
    onError: () => void client.invalidateQueries({ queryKey }),
  })
}

export type PairingKind = "device" | "computer" | "browser"

/** Makes a code that pairs one device. A new one replaces the last. */
export function usePairDevice(): UseMutationResult<
  RemotePairing,
  Error,
  PairingKind
> {
  return useMutation({
    mutationFn: (kind: PairingKind) =>
      callDesktop("create_remote_pairing", { kind }, remotePairingSchema),
    meta: { errorTitle: "Couldn’t make a pairing code" },
  })
}

/** Disconnects a device for good, until it's paired again. */
export function useRemoveDevice(): UseMutationResult<
  RemoteStatus,
  Error,
  string
> {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (deviceId: string) =>
      callDesktop("revoke_remote_device", { deviceId }, remoteStatusSchema),
    meta: { errorTitle: "Couldn’t remove the device" },
    onSuccess: (status) => client.setQueryData(queryKey, status),
  })
}
