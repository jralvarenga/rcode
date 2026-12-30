import {
  type UseMutationResult,
  type UseQueryResult,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"

import {
  chooseServer,
  fetchServerStatus,
  type ServerChoice,
} from "@/lib/host/server"
import { isDesktopApp } from "@/lib/platform"
import type { ServerStatus } from "@/models/server"

const queryKey = ["server-status"]

/** Whether this computer’s chats run in a server. */
export function useServerStatus(): UseQueryResult<ServerStatus> {
  return useQuery({
    queryKey,
    queryFn: fetchServerStatus,
    enabled: isDesktopApp,
    meta: { errorTitle: "Couldn’t read whether rcode runs as a server" },
  })
}

/** Turns the server on or off, which restarts rcode. */
export function useChooseServer(): UseMutationResult<
  void,
  Error,
  ServerChoice
> {
  const client = useQueryClient()
  return useMutation({
    mutationFn: chooseServer,
    meta: { errorTitle: "Couldn’t change how rcode runs" },
    onSettled: () => client.invalidateQueries({ queryKey }),
  })
}
