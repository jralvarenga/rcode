import { useConnectStatus } from "@/hooks/remote/use-connect"
import { useRemoteStatus } from "@/hooks/remote/use-remote"
import { type HookOrigin, hookOrigin } from "@/lib/workflows/hook-address"

/** Where workflows' webhooks get in now, or nothing while that's being read. */
export function useHookOrigin(): HookOrigin | undefined {
  const connect = useConnectStatus()
  const remote = useRemoteStatus()
  if (connect.isPending && remote.isPending) return undefined
  return hookOrigin(connect.data, remote.data)
}
