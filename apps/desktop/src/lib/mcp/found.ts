import type { AgentServer } from "@/models/agents/extras"
import type { AgentId } from "@/models/chat"
import type { FoundServer, McpServer, OwnServer } from "@/models/mcp"

/** A server an agent has on its own. */
export type AgentMcpServer = Omit<FoundServer, "sources"> & {
  key: string
  providers: AgentId[]
  /** Where it's written. Empty when only the CLI lists it. */
  sources: FoundServer["sources"]
  /** What its CLI says about it, when it does. */
  status: AgentServer["status"] | undefined
  /** Where the CLI says it is. */
  host: string | null
  /** The agents that can be told to leave it out. */
  leavers: AgentId[]
}

/** What one provider's CLI lists. */
export type Listed = { provider: AgentId; servers: readonly AgentServer[] }

/**
 * The agents whose CLI can leave out a server for one session. Codex only
 * takes it for one in the person's own config.
 */
function listLeavers(
  providers: readonly AgentId[],
  sources: FoundServer["sources"]
): AgentId[] {
  return providers.filter(
    (provider) =>
      provider === "claude" ||
      (provider === "openai" &&
        sources.some((from) => from.provider === "openai" && !from.project))
  )
}

/**
 * Joins what the agents' files name with what their CLIs list, which adds
 * connectors and plugins and says how each one is.
 */
export function joinServers(
  found: readonly FoundServer[],
  listed: readonly Listed[]
): AgentMcpServer[] {
  const servers: AgentMcpServer[] = found.map((server, index) => {
    const providers = [
      ...new Set(server.sources.map(({ provider }) => provider)),
    ]
    return {
      ...server,
      key: `${index}:${server.name}`,
      providers,
      status: undefined,
      host: null,
      leavers: listLeavers(providers, server.sources),
    }
  })
  for (const { provider, servers: all } of listed) {
    for (const { name, status, host } of all) {
      // The CLI was asked outside of any project, so it means the person's own.
      const known =
        servers.find(
          (server) =>
            server.name === name &&
            server.sources.some(
              (from) => from.provider === provider && !from.project
            )
        ) ??
        servers.find(
          (server) =>
            server.name === name &&
            !server.sources.length &&
            server.host === host
        )
      if (!known) {
        servers.push({
          key: `${provider}:${name}`,
          name,
          server: null,
          valuesToEnter: [],
          dropped: [],
          providers: [provider],
          sources: [],
          status,
          host,
          leavers: listLeavers([provider], []),
        })
        continue
      }
      known.status ??= status
      known.host ??= host
      if (!known.providers.includes(provider)) {
        known.providers.push(provider)
        known.leavers = listLeavers(known.providers, known.sources)
      }
    }
  }
  return servers.toSorted((a, b) => a.name.localeCompare(b.name))
}

/** Whether two servers run the same thing or are at the same address. */
function isSamePlace(one: McpServer, other: McpServer): boolean {
  if (one.type === "http") return other.type === "http" && one.url === other.url
  return (
    other.type === "stdio" &&
    one.command === other.command &&
    one.args.join("\n") === other.args.join("\n")
  )
}

/** The server of rcode's that an agent's is, by name or by where it is. */
export function findOwn(
  { name, server }: AgentMcpServer,
  own: readonly OwnServer[]
): OwnServer | undefined {
  return (
    own.find((one) => one.name === name) ??
    own.find((one) => server && isSamePlace(one.server, server))
  )
}

/** Keeps the servers of a provider whose name or place has every word. */
export function filterServers(
  servers: readonly AgentMcpServer[],
  query: string,
  provider: AgentId | undefined
): AgentMcpServer[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return servers.filter(({ name, host, providers }) => {
    if (provider && !providers.includes(provider)) return false
    const text = `${name} ${host ?? ""}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
}
