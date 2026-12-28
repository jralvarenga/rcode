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
import { type ConnectStatus, connectStatusSchema } from "@/models/remote"

const queryKey = ["connect-status"]

/** Whether the T3 Code apps of the person's account reach this computer. */
export function useConnectStatus(): UseQueryResult<ConnectStatus> {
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
    queryFn: () => callDesktop("connect_status", {}, connectStatusSchema),
    enabled: isTauri(),
    meta: { errorTitle: "Couldn’t read T3 Connect" },
  })
}

function useChangeConnect<T>(
  change: (value: T) => Promise<ConnectStatus>,
  errorTitle: string
): UseMutationResult<ConnectStatus, Error, T> {
  const client = useQueryClient()
  return useMutation({
    mutationFn: change,
    meta: { errorTitle },
    onSuccess: (status) => client.setQueryData(queryKey, status),
    onError: () => void client.invalidateQueries({ queryKey }),
  })
}

/** In this computer's browser, or with a code on any device. */
export type ConnectSignIn = "browser" | "code"

/** Turns T3 Connect on or tries again. A sign-in can come first. */
export function useTurnOnConnect(): UseMutationResult<
  ConnectStatus,
  Error,
  ConnectSignIn
> {
  return useChangeConnect(
    (how: ConnectSignIn) =>
      callDesktop("turn_on_connect", { how }, connectStatusSchema),
    "Couldn’t turn on T3 Connect"
  )
}

export function useCancelConnectSignIn(): UseMutationResult<
  ConnectStatus,
  Error,
  void
> {
  return useChangeConnect(
    () => callDesktop("cancel_connect_sign_in", {}, connectStatusSchema),
    "Couldn’t cancel the sign-in"
  )
}

/** Takes this computer out of the T3 account, and stays signed in. */
export function useTurnOffConnect(): UseMutationResult<
  ConnectStatus,
  Error,
  void
> {
  return useChangeConnect(
    () => callDesktop("turn_off_connect", {}, connectStatusSchema),
    "T3 Connect didn’t turn off cleanly"
  )
}

export function useSignOutConnect(): UseMutationResult<
  ConnectStatus,
  Error,
  void
> {
  return useChangeConnect(
    () => callDesktop("sign_out_connect", {}, connectStatusSchema),
    "Couldn’t sign out of T3 cleanly"
  )
}
