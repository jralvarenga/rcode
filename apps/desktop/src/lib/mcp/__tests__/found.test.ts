import { describe, expect, test } from "bun:test"

import { filterServers, findOwn, joinServers } from "@/lib/mcp/found"
import type { AgentId } from "@/models/chat"
import type { FoundServer, McpServer } from "@/models/mcp"

const http = (url: string): McpServer => ({
  type: "http",
  url,
  headers: [],
  oauth: null,
})

const found = (
  name: string,
  provider: AgentId,
  project: string | null = null
): FoundServer => ({
  name,
  server: http(`https://${name}.example`),
  valuesToEnter: [],
  dropped: [],
  sources: [{ provider, file: "~/file", project, isDisabled: false }],
})

const listed = (
  provider: AgentId,
  name: string,
  host: string | null = null
) => ({
  provider,
  servers: [{ name, status: "connected" as const, host }],
})

describe("joinServers", () => {
  test("gives a server of a file the status its CLI says", () => {
    const servers = joinServers(
      [found("linear", "claude")],
      [listed("claude", "linear")]
    )
    expect(servers).toHaveLength(1)
    expect(servers[0]).toMatchObject({ status: "connected" })
  })

  test("lists connectors and plugins only the CLI knows", () => {
    const [server] = joinServers(
      [],
      [listed("claude", "claude.ai Gmail", "gmail.example")]
    )
    expect(server).toMatchObject({
      server: null,
      host: "gmail.example",
      leavers: ["claude"],
    })
  })

  test("doesn’t take a project’s server for the person’s own", () => {
    const servers = joinServers(
      [found("linear", "claude", "~/app")],
      [listed("claude", "linear")]
    )
    expect(servers.map(({ status }) => status)).toEqual([
      undefined,
      "connected",
    ])
  })

  test("only offers to leave out what a CLI can", () => {
    const leavers = (server: FoundServer) =>
      joinServers([server], [])[0]?.leavers
    expect(leavers(found("a", "claude", "~/app"))).toEqual(["claude"])
    expect(leavers(found("a", "openai"))).toEqual(["openai"])
    expect(leavers(found("a", "openai", "~/app"))).toEqual([])
    expect(leavers(found("a", "gemini"))).toEqual([])
  })
})

test("finds rcode’s own by name or by where it is", () => {
  const [server] = joinServers([found("Linear", "claude")], [])
  if (!server) throw new Error("no server")
  const own = (name: string, url: string) => [
    { name, isEnabled: true, isSignedIn: false, server: http(url) },
  ]
  expect(findOwn(server, own("mine", "https://Linear.example"))?.name).toBe(
    "mine"
  )
  expect(findOwn(server, own("Linear", "https://b.example"))?.name).toBe(
    "Linear"
  )
  expect(findOwn(server, own("mine", "https://b.example"))).toBeUndefined()
})

test("filters by every word and by agent", () => {
  const servers = joinServers(
    [found("linear", "claude"), found("neon", "gemini")],
    [listed("claude", "claude.ai Linear", "mcp.linear.app")]
  )
  const names = (query: string, provider?: AgentId) =>
    filterServers(servers, query, provider).map(({ name }) => name)
  expect(names("linear mcp")).toEqual(["claude.ai Linear"])
  expect(names("", "gemini")).toEqual(["neon"])
})
