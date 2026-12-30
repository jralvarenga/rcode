import {
  type QueryClient,
  type UseMutationResult,
  type UseQueryResult,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { isTauri } from "@tauri-apps/api/core"
import { z } from "zod"

import { callDesktop } from "@/lib/desktop"
import { noteMcpChange } from "@/lib/mcp/revision"
import {
  type McpServer,
  type McpServers,
  type McpStatus,
  mcpServersSchema,
  mcpStatusSchema,
} from "@/models/mcp"

/** Where rcode's own servers are cached. */
export const mcpServersKey = ["mcp-servers"]
const queryKey = mcpServersKey
const statusKey = (name: string) => ["mcp-status", name]
const signInKey = (name: string) => ["mcp-sign-in", name]
const CHECK_FRESH_FOR_MS = 60_000

/** rcode's own MCP servers. */
export function useMcpServers(): UseQueryResult<McpServers> {
  return useQuery({
    queryKey,
    queryFn: () => callDesktop("mcp_servers", {}, mcpServersSchema),
    enabled: isTauri(),
    meta: { errorTitle: "Couldn’t read your MCP servers" },
  })
}

/** Shows what is saved now, and has agents start again to get it. */
function apply(client: QueryClient, servers: McpServers, name?: string): void {
  client.setQueryData(queryKey, servers)
  noteMcpChange()
  if (name) void client.invalidateQueries({ queryKey: statusKey(name) })
}

type SaveInput = { name: string; server: McpServer; isNew: boolean }

/** Adds a server, or changes one. */
export function useSaveMcpServer(): UseMutationResult<
  McpServers,
  Error,
  SaveInput
> {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: SaveInput) =>
      callDesktop("save_mcp_server", input, mcpServersSchema),
    meta: { errorTitle: "Couldn’t save the MCP server" },
    onSuccess: (servers, { name }) => apply(client, servers, name),
  })
}

/** Turns one of rcode's servers on or off. */
export function useEnableMcpServer(
  name: string
): UseMutationResult<McpServers, Error, boolean> {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (isEnabled: boolean) =>
      callDesktop("enable_mcp_server", { name, isEnabled }, mcpServersSchema),
    meta: { errorTitle: `Couldn’t change ${name}` },
    onSuccess: (servers) => apply(client, servers, name),
  })
}

/** Removes a server along with its secrets and its sign-in. */
export function useRemoveMcpServer(
  name: string
): UseMutationResult<McpServers, Error, void> {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () =>
      callDesktop("remove_mcp_server", { name }, mcpServersSchema),
    meta: { errorTitle: `Couldn’t remove ${name}` },
    onSuccess: (servers) => {
      apply(client, servers)
      client.removeQueries({ queryKey: statusKey(name) })
    },
  })
}

/** Whether a server answers, asked the way an agent does. */
export function useMcpStatus(
  name: string,
  isEnabled: boolean
): UseQueryResult<McpStatus> {
  return useQuery({
    queryKey: statusKey(name),
    queryFn: () => callDesktop("check_mcp_server", { name }, mcpStatusSchema),
    enabled: isEnabled && isTauri(),
    staleTime: CHECK_FRESH_FOR_MS,
    meta: { errorTitle: `Couldn’t check ${name}` },
  })
}

type SignIn = {
  /** Whether it waits for the browser, also after Settings was closed. */
  isPending: boolean
  signIn: () => void
  cancel: () => void
  signOut: () => void
}

/** Signs in to a server in the browser, and out of it. */
export function useMcpSignIn(name: string): SignIn {
  const client = useQueryClient()
  const isPending = useIsMutating({ mutationKey: signInKey(name) }) > 0
  const start = useMutation({
    mutationKey: signInKey(name),
    mutationFn: () =>
      callDesktop("sign_in_mcp_server", { name }, mcpServersSchema),
    meta: { errorTitle: `Couldn’t sign in to ${name}` },
    onSuccess: (servers) => apply(client, servers, name),
  })
  const stop = useMutation({
    mutationFn: () => callDesktop("cancel_mcp_sign_in", { name }, z.null()),
    meta: { errorTitle: `Couldn’t cancel the sign-in to ${name}` },
  })
  const signOut = useMutation({
    mutationFn: () =>
      callDesktop("sign_out_mcp_server", { name }, mcpServersSchema),
    meta: { errorTitle: `Couldn’t sign out of ${name}` },
    onSuccess: (servers) => apply(client, servers, name),
  })
  return {
    isPending,
    signIn: () => start.mutate(),
    cancel: () => stop.mutate(),
    signOut: () => signOut.mutate(),
  }
}

/** Leaves an agent's own server out of rcode's chats, or lets it back in. */
export function useLeaveOutServer(
  name: string
): UseMutationResult<McpServers, Error, boolean> {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (isOff: boolean) =>
      callDesktop("leave_out_agent_server", { name, isOff }, mcpServersSchema),
    meta: { errorTitle: `Couldn’t change ${name}` },
    onSuccess: (servers) => apply(client, servers),
  })
}
