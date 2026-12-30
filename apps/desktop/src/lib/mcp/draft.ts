import type { McpField, McpServer } from "@/models/mcp"

/** A variable or a header while it's written. */
export type FieldDraft = Omit<McpField, "reference"> & {
  id: string
  /** The 1Password account `value` is a reference of, when it isn't typed. */
  account: string | null
}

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
  clientSecretAccount: string | null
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
    account: null,
  }
}

const withIds = (fields: readonly McpField[]): FieldDraft[] =>
  fields.map(({ reference, ...field }) => ({
    ...field,
    id: crypto.randomUUID(),
    // A reference isn't a secret, so it's there to edit and nothing is kept.
    ...(reference && { value: reference.reference, savedAs: null }),
    account: reference?.account ?? null,
  }))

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
    clientSecret: http?.oauth?.reference?.reference ?? "",
    clientSecretAccount: http?.oauth?.reference?.account ?? null,
    hasSavedSecret: Boolean(
      http?.oauth?.hasSavedSecret && !http.oauth.reference
    ),
    issuer: http?.oauth?.issuer ?? "",
    tokenEndpoint: http?.oauth?.tokenEndpoint ?? "",
  }
}

/** Rows nobody wrote in don't count. */
const written = (fields: readonly FieldDraft[]): McpField[] =>
  fields
    .filter(({ name, value }) => name.trim() || value)
    .map(({ id: _, account, ...field }) =>
      account
        ? {
            ...field,
            value: "",
            isSecret: true,
            savedAs: null,
            reference: { account, reference: field.value.trim() },
          }
        : { ...field, reference: null }
    )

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
          secret: draft.clientSecretAccount ? null : draft.clientSecret || null,
          hasSavedSecret: draft.hasSavedSecret,
          reference: draft.clientSecretAccount
            ? {
                account: draft.clientSecretAccount,
                reference: draft.clientSecret.trim(),
              }
            : null,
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
