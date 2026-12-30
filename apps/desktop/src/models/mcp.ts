import { z } from "zod"

import { agentIdSchema } from "@/models/agents/connection"

/** Where 1Password keeps a key. Rust reads it when a server needs it. */
export const vaultRefSchema = z.object({
  account: z.string(),
  /** `op://vault/item/field`, with what goes before it, such as `Bearer `. */
  reference: z.string(),
})

/** An environment variable or a header. */
const mcpFieldSchema = z.object({
  name: z.string(),
  /** Empty for a saved secret, which never comes back. */
  value: z.string(),
  isSecret: z.boolean(),
  /** The name its secret is saved under. Sent back to keep it. */
  savedAs: z.string().nullable(),
  reference: vaultRefSchema.nullable().default(null),
})

const mcpClientSchema = z.object({
  id: z.string(),
  secret: z.string().nullable(),
  hasSavedSecret: z.boolean(),
  reference: vaultRefSchema.nullable().default(null),
  issuer: z.string().nullable(),
  tokenEndpoint: z.string().nullable(),
})

/** How an agent reaches a server. */
export const mcpServerSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("stdio"),
    command: z.string(),
    args: z.array(z.string()),
    env: z.array(mcpFieldSchema),
  }),
  z.object({
    type: z.literal("http"),
    url: z.string(),
    headers: z.array(mcpFieldSchema),
    oauth: mcpClientSchema.nullable(),
  }),
])

/** rcode's own servers, and the agents' own that its chats leave out. */
export const mcpServersSchema = z.object({
  servers: z.array(
    z.object({
      name: z.string(),
      isEnabled: z.boolean(),
      isSignedIn: z.boolean(),
      server: mcpServerSchema,
    })
  ),
  agentServersOff: z.array(z.string()),
})

export const mcpStatusSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("connected") }),
  /** A command that is there. It only runs with an agent. */
  z.object({ type: z.literal("command") }),
  z.object({ type: z.literal("noCommand") }),
  z.object({ type: z.literal("needsSignIn") }),
  z.object({ type: z.literal("refused") }),
  z.object({
    type: z.literal("unreachable"),
    /** What it answered, when it did. */
    code: z.number().nullable(),
  }),
  z.object({ type: z.literal("missingVariables"), names: z.array(z.string()) }),
  z.object({ type: z.literal("unreadableKey"), reference: z.string() }),
])

/** A server in the agents' own config files. */
export const foundServerSchema = z.object({
  name: z.string(),
  /** `null` when rcode can't run it. */
  server: mcpServerSchema.nullable(),
  /** Variables and headers whose values the person enters again. */
  valuesToEnter: z.array(z.string()),
  /** Settings rcode has no place for. */
  dropped: z.array(z.string()),
  sources: z.array(
    z.object({
      provider: agentIdSchema,
      file: z.string(),
      project: z.string().nullable(),
      isDisabled: z.boolean(),
    })
  ),
})

export type VaultRef = z.infer<typeof vaultRefSchema>
export type McpField = z.infer<typeof mcpFieldSchema>
export type McpServer = z.infer<typeof mcpServerSchema>
export type McpServers = z.infer<typeof mcpServersSchema>
export type OwnServer = McpServers["servers"][number]
export type McpStatus = z.infer<typeof mcpStatusSchema>
export type FoundServer = z.infer<typeof foundServerSchema>
