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
  type OutsideCode,
  type OutsideLevel,
  type OutsideStatus,
  outsideCodeSchema,
  outsideStatusSchema,
} from "@/models/outside"

export const outsideKey = ["outside-status"]

/**
 * Reads again whenever an app signs in, asks or is let in (FR-OR-9), and when
 * T3 Connect changes, since its tunnel is the address cloud apps use.
 */
export function useOutsideChanges(): void {
  const client = useQueryClient()
  useEffect(() => {
    if (!isTauri()) return
    const listeners = ["outside-changed", "remote-changed"].map((event) =>
      onDesktopEvent(
        event,
        z.unknown(),
        () => void client.invalidateQueries({ queryKey: outsideKey })
      )
    )
    return () => {
      for (const { stop } of listeners) stop()
    }
  }, [client])
}

/** Whether outside apps can connect, where, which asked and which may. */
export function useOutsideStatus(): UseQueryResult<OutsideStatus> {
  useOutsideChanges()
  return useQuery({
    queryKey: outsideKey,
    queryFn: () => callDesktop("outside_status", {}, outsideStatusSchema),
    enabled: isTauri(),
    meta: { errorTitle: "Couldn’t read the apps that use rcode" },
  })
}

function useSetStatus() {
  const client = useQueryClient()
  return {
    onSuccess: (status: OutsideStatus) =>
      client.setQueryData(outsideKey, status),
    onError: () => void client.invalidateQueries({ queryKey: outsideKey }),
  }
}

export function useEnableOutside(): UseMutationResult<
  OutsideStatus,
  Error,
  boolean
> {
  return useMutation({
    mutationFn: (isEnabled: boolean) =>
      callDesktop("set_outside_enabled", { isEnabled }, outsideStatusSchema),
    meta: { errorTitle: "Couldn’t change whether other apps can use rcode" },
    ...useSetStatus(),
  })
}

/** The person lets a waiting sign-in in, at most at `level`. */
export function useApproveSignIn(): UseMutationResult<
  OutsideStatus,
  Error,
  { requestId: string; level: OutsideLevel }
> {
  return useMutation({
    mutationFn: (asked) =>
      callDesktop("approve_outside_sign_in", asked, outsideStatusSchema),
    meta: { errorTitle: "Couldn’t approve the app" },
    ...useSetStatus(),
  })
}

export function useDenySignIn(): UseMutationResult<
  OutsideStatus,
  Error,
  string
> {
  return useMutation({
    mutationFn: (requestId: string) =>
      callDesktop("deny_outside_sign_in", { requestId }, outsideStatusSchema),
    meta: { errorTitle: "Couldn’t deny the app" },
    ...useSetStatus(),
  })
}

/** A one-time code for the sign-in page. A new one replaces the last. */
export function useOutsideCode(): UseMutationResult<
  OutsideCode,
  Error,
  OutsideLevel
> {
  return useMutation({
    mutationFn: (level: OutsideLevel) =>
      callDesktop("create_outside_code", { level }, outsideCodeSchema),
    meta: { errorTitle: "Couldn’t make a code" },
  })
}

export function useRevokeAgent(): UseMutationResult<
  OutsideStatus,
  Error,
  string
> {
  return useMutation({
    mutationFn: (agentId: string) =>
      callDesktop("revoke_outside_agent", { agentId }, outsideStatusSchema),
    meta: { errorTitle: "Couldn’t sign the app out" },
    ...useSetStatus(),
  })
}
