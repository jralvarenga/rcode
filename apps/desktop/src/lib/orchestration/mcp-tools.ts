import { z } from "zod"

import { mcpServersKey } from "@/hooks/mcp/use-mcp-servers"
import { callDesktop } from "@/lib/desktop"
import { noteMcpChange } from "@/lib/mcp/revision"
import {
  type AgentTool,
  type Caller,
  projectOf,
  refuseUnasked,
  tool,
} from "@/lib/orchestration/tool"
import { queryClient } from "@/lib/query-client"
import { type McpServers, mcpServersSchema } from "@/models/mcp"

const name = z
  .string()
  .regex(/^[a-z][a-z0-9_-]{0,47}$/)
  .describe("Lowercase letters, digits, - and _, starting with a letter.")

/** A variable's value as an agent gives it. */
const value = z
  .union([
    z.string().max(10_000),
    z
      .object({
        secretRef: z.string().describe("From request_secret."),
        prefix: z
          .string()
          .max(100)
          .optional()
          .describe("What goes before it, such as `Bearer `."),
      })
      .strict(),
    z
      .object({ stored: z.literal(true) })
      .strict()
      .describe("Keeps the secret saved under this name."),
  ])
  .describe(
    // biome-ignore lint/suspicious/noTemplateCurlyInString: MCP config syntax, not a template
    "Plain text, `${ENV_VAR}`, `{ secretRef, prefix? }` from request_secret, or `{ stored: true }` to keep a saved secret."
  )

const variables = z.record(z.string().min(1).max(200), value)

const server = z
  .object({
    command: z.string().min(1).max(2000).optional(),
    args: z.array(z.string().max(2000)).max(100).optional(),
    env: variables.optional().describe("The command's environment."),
    url: z.string().min(1).max(2000).optional(),
    headers: variables.optional(),
    oauth: z
      .object({
        clientId: z.string().min(1).max(500),
        clientSecret: value.optional(),
        issuer: z.string().max(2000).optional(),
        tokenEndpoint: z.string().max(2000).optional(),
      })
      .optional()
      .describe("A client the person registered, for servers that need one."),
    enabled: z.boolean().optional(),
  })
  .refine(
    ({ command, url }) => Boolean(command) !== Boolean(url),
    "Give a `command` (with `args` and `env`) or a `url` (with `headers` and `oauth`)."
  )

type Value = z.infer<typeof value>
type Field = {
  name: string
  value: string
  isSecret: boolean
  savedAs: string | null
  secretRef?: { secretRef: string; prefix?: string }
}

function toField(fieldName: string, given: Value): Field {
  if (typeof given === "string") {
    return { name: fieldName, value: given, isSecret: false, savedAs: null }
  }
  if ("stored" in given) {
    return { name: fieldName, value: "", isSecret: true, savedAs: fieldName }
  }
  return {
    name: fieldName,
    value: "",
    isSecret: true,
    savedAs: null,
    secretRef: given,
  }
}

function toFields(given: Record<string, Value> = {}): Field[] {
  return Object.entries(given).map(([key, one]) => toField(key, one))
}

/** The form Rust takes, with references for Rust to swap for their values. */
function toForm(given: z.infer<typeof server>): unknown {
  if (given.command) {
    return {
      type: "stdio",
      command: given.command,
      args: given.args ?? [],
      env: toFields(given.env),
    }
  }
  const { oauth } = given
  const secret = oauth?.clientSecret
  return {
    type: "http",
    url: given.url,
    headers: toFields(given.headers),
    oauth: oauth
      ? {
          id: oauth.clientId,
          secret: typeof secret === "string" ? secret : null,
          hasSavedSecret: Boolean(secret && typeof secret !== "string"),
          issuer: oauth.issuer ?? null,
          tokenEndpoint: oauth.tokenEndpoint ?? null,
          ...(secret &&
            typeof secret !== "string" &&
            "secretRef" in secret && { secretRef: secret }),
        }
      : null,
  }
}

/** What an agent reads of the servers: never a saved secret. */
function describe({ servers }: McpServers) {
  const shown = (
    fields: { name: string; value: string; isSecret: boolean }[]
  ) =>
    Object.fromEntries(
      fields.map((field) => [
        field.name,
        field.isSecret ? { stored: true } : field.value,
      ])
    )
  return {
    servers: Object.fromEntries(
      servers.map(({ name, isEnabled, isSignedIn, server }) => [
        name,
        server.type === "stdio"
          ? {
              enabled: isEnabled,
              command: server.command,
              args: server.args,
              env: shown(server.env),
            }
          : {
              enabled: isEnabled,
              url: server.url,
              headers: shown(server.headers),
              isSignedIn,
              ...(server.oauth && {
                oauth: {
                  clientId: server.oauth.id,
                  ...(server.oauth.issuer && { issuer: server.oauth.issuer }),
                  ...(server.oauth.tokenEndpoint && {
                    tokenEndpoint: server.oauth.tokenEndpoint,
                  }),
                  ...(server.oauth.hasSavedSecret && {
                    clientSecret: { stored: true },
                  }),
                },
              }),
            },
      ])
    ),
  }
}

/**
 * Only a chat with Full access may change them, and only when the person
 * asked: a command of a server runs in every chat.
 */
function refuseUnlessFull(caller: Caller): void {
  if (caller.own.access !== "full") {
    throw new Error(
      "Changing rcode's MCP servers needs Full access, since they run in every chat. Ask the person to change it in Settings → Agents → MCP servers."
    )
  }
  refuseUnasked(caller)
}

/** Shows what changed, and has every agent start again with it. */
function changed(servers: McpServers): McpServers {
  queryClient.setQueryData(mcpServersKey, servers)
  noteMcpChange()
  return servers
}

export const mcpTools: readonly AgentTool[] = [
  tool({
    name: "list_mcp_servers",
    description:
      "Lists the MCP servers rcode gives every agent (Settings → Agents → MCP servers). A saved secret shows as `{ stored: true }`.",
    isReadOnly: true,
    schema: z.object({}),
    run: async () =>
      describe(await callDesktop("mcp_servers", {}, mcpServersSchema)),
  }),
  tool({
    name: "update_mcp_server",
    description:
      // biome-ignore lint/suspicious/noTemplateCurlyInString: MCP config syntax, not a template
      'Adds, replaces or removes (`server: null`) one of the MCP servers rcode gives every agent. Only with Full access, when the person asked. A secret is `${ENV_VAR}`, `{ secretRef, prefix? }` from request_secret with `delivery: "secretRef"`, or `{ stored: true }` to keep a saved one, only with the same command or address. Never put a secret in plain text.',
    schema: z.object({
      name,
      server: server.nullable(),
    }),
    run: async (input, caller) => {
      refuseUnlessFull(caller)
      const known = await callDesktop("mcp_servers", {}, mcpServersSchema)
      const exists = known.servers.some((one) => one.name === input.name)
      if (!input.server) {
        if (!exists) throw new Error(`rcode has no server ${input.name}.`)
        const left = await callDesktop(
          "remove_mcp_server",
          { name: input.name },
          mcpServersSchema
        )
        return describe(changed(left))
      }
      const { chat } = caller
      let saved = await callDesktop(
        "save_agent_mcp_server",
        {
          name: input.name,
          server: toForm(input.server),
          isNew: !exists,
          owner: {
            chatId: chat.id,
            projectId: projectOf(chat.folder)?.id ?? null,
          },
        },
        mcpServersSchema
      )
      if (input.server.enabled !== undefined) {
        saved = await callDesktop(
          "enable_mcp_server",
          { name: input.name, isEnabled: input.server.enabled },
          mcpServersSchema
        )
      }
      return describe(changed(saved))
    },
  }),
]
