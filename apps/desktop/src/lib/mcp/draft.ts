import type { McpField, McpServer } from "@/models/mcp"

/** A variable or a header while it's written. */
export type FieldDraft = McpField & { id: string }

/** The form of a server. Both kinds are kept, so switching loses nothing. */
export type ServerDraft = {
  name: string
  type: McpServer["type"]
  command: string
  /** One per line. */
  args: string
  env: FieldDraft[]
  url: string
  headers: FieldDraft[]
  /** Whether the person registered a client with the server. */
  hasClient: boolean
  clientId: string
  clientSecret: string
  hasSavedSecret: boolean
  issuer: string
  tokenEndpoint: string
}

const LONGEST_NAME = 48

/** An empty row. A new value is a secret until the person says otherwise. */
export function newField(): FieldDraft {
  return {
    id: crypto.randomUUID(),
    name: "",
    value: "",
    isSecret: true,
    savedAs: null,
  }
}

const withIds = (fields: readonly McpField[]): FieldDraft[] =>
  fields.map((field) => ({ ...field, id: crypto.randomUUID() }))

/** The form of a server there is, or an empty one. */
export function toDraft(name = "", server?: McpServer): ServerDraft {
  const stdio = server?.type === "stdio" ? server : undefined
  const http = server?.type === "http" ? server : undefined
  return {
    name,
    type: server?.type ?? "http",
    command: stdio?.command ?? "",
    args: stdio?.args.join("\n") ?? "",
    env: withIds(stdio?.env ?? []),
    url: http?.url ?? "",
    headers: withIds(http?.headers ?? []),
    hasClient: Boolean(http?.oauth),
    clientId: http?.oauth?.id ?? "",
    clientSecret: "",
    hasSavedSecret: http?.oauth?.hasSavedSecret ?? false,
    issuer: http?.oauth?.issuer ?? "",
    tokenEndpoint: http?.oauth?.tokenEndpoint ?? "",
  }
}

/** Rows nobody wrote in don't count. */
const written = (fields: readonly FieldDraft[]): McpField[] =>
  fields
    .filter(({ name, value }) => name.trim() || value)
    .map(({ id: _, ...field }) => field)

/**
 * The server a form describes. `before` keeps arguments the person didn't
 * touch as they were, since one can have a line break of its own.
 */
export function toServer(draft: ServerDraft, before?: McpServer): McpServer {
  if (draft.type === "stdio") {
    const kept = before?.type === "stdio" ? before.args : []
    return {
      type: "stdio",
      command: draft.command.trim(),
      args:
        kept.join("\n") === draft.args
          ? kept
          : draft.args
              .split("\n")
              .map((line) => line.trim())
              .filter(Boolean),
      env: written(draft.env),
    }
  }
  return {
    type: "http",
    url: draft.url.trim(),
    headers: written(draft.headers),
    oauth: draft.hasClient
      ? {
          id: draft.clientId,
          secret: draft.clientSecret || null,
          hasSavedSecret: draft.hasSavedSecret,
          issuer: draft.issuer || null,
          tokenEndpoint: draft.tokenEndpoint || null,
        }
      : null,
  }
}

/**
 * A name rcode can use for a server that is called something else. The CLIs
 * build tool names from it, and `rcode` is for rcode's own tools.
 */
export function suggestName(name: string): string {
  const plain = name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[^a-z]+/, "")
    .replace(/[-_]+$/, "")
  const safe = plain.startsWith("rcode") ? `my-${plain}` : plain
  return safe.slice(0, LONGEST_NAME) || "server"
}
