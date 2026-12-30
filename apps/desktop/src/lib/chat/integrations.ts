import type { AgentPermission, AgentTool } from "@/models/agents/session"
import type { ChatTurn } from "@/models/chat"

/** The MCP server and tool a call is for. */
export type Integration = {
  /** The server's name, as the CLI writes it in the names of its tools. */
  server: string
  /** What it's called: "Vercel". */
  name: string
  /** What its tool does: "list projects". */
  action: string
  /** The host its icon is from, when the CLI says. */
  host: string | undefined
}

type Call = Pick<AgentTool, "kind" | "subject" | "integration">

/** Reads which integration a call uses. rcode's own tools aren't one. */
export function findIntegration({
  kind,
  subject,
  integration: shown,
}: Call): Integration | undefined {
  if (kind !== "other") return
  const [, server, tool] =
    /^(\S+) · (\S+)$/.exec(subject.split("\n")[0] ?? "") ?? []
  if (!server || !tool || server === "rcode") return
  const site = shown?.site
  return {
    server,
    name:
      shown?.name ??
      server.replace(/^claude_ai_/, "").replaceAll(/[_-]+/g, " "),
    action: shown?.action ?? tool.replaceAll(/[_-]+/g, " "),
    host: site && URL.canParse(site) ? new URL(site).host : undefined,
  }
}

/**
 * Reads which integration a request is for. Only the call it's about says how
 * the CLI presents it.
 */
export function findRequested(
  { toolId, kind, subject }: AgentPermission,
  { parts }: Pick<ChatTurn, "parts">
): Integration | undefined {
  const call = parts.find((part) => part.type === "tool" && part.id === toolId)
  const integration = call?.type === "tool" ? call.tool.integration : undefined
  return findIntegration({ kind, subject, integration })
}

/** Finds a server by the name its tools have, which has no spaces or dots. */
export function findServer<T extends { name: string }>(
  servers: readonly T[] | undefined,
  { server }: Integration
): T | undefined {
  return servers?.find(({ name }) => name.replaceAll(/[^\w-]/g, "_") === server)
}
