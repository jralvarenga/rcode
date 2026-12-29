import { z } from "zod"
import { create } from "zustand"
import { createJSONStorage, persist } from "zustand/middleware"

import { callDesktop } from "@/lib/desktop"
import { sharedStorage } from "@/lib/host/shared-storage"
import type { HostAccount } from "@/models/accounts/connection"
import type { McpServers, VaultRef } from "@/models/mcp"

const NAME = "[A-Za-z0-9._-](?:[A-Za-z0-9 ._-]*[A-Za-z0-9._-])?"
/** `op://vault/item/field`, as Rust checks it again before reading one. */
const REFERENCE = new RegExp(
  String.raw`^op://${NAME}(?:/${NAME}){2,3}(?:\?[a-z-]+=[A-Za-z0-9_-]+)?$`
)

export const REFERENCE_EXAMPLE = "op://vault/item/field"

/** An account keys can be read from. */
export type OnePasswordAccount = {
  /** What `op --account` takes. */
  id: string
  label: string
}

type OnePasswordStore = { accounts: OnePasswordAccount[] }

/**
 * The 1Password accounts turned on in Settings, which every place that takes a
 * key offers. They stay on this computer: another one can have other accounts
 * in its `op`, so they aren't synced.
 */
export const useOnePassword = create<OnePasswordStore>()(
  persist((): OnePasswordStore => ({ accounts: [] }), {
    name: "rcode-1password",
    // The engine reads references too, for a task another computer handed it.
    storage: createJSONStorage(() => sharedStorage),
  })
)

/** The accounts that are on. */
export function onePasswordAccounts(): readonly OnePasswordAccount[] {
  return useOnePassword.getState().accounts
}

/** Offers an account as the source of keys, or stops offering it. */
export function offerAccount(account: OnePasswordAccount, isOn: boolean): void {
  useOnePassword.setState(({ accounts }) => {
    const others = accounts.filter(({ id }) => id !== account.id)
    return { accounts: isOn ? [...others, account] : others }
  })
}

/**
 * How an account is called where it's picked. Several of one person have the
 * same email, so those also say where they are.
 */
export function accountLabel(
  { key, name, login, hostname }: HostAccount,
  all: readonly HostAccount[]
): string {
  const own = name || login || hostname
  const isShared = all.some(
    (other) => other.key !== key && (other.name || other.login) === own
  )
  return isShared ? `${own} · ${hostname.split(".")[0]}` : own
}

/**
 * The account to read a reference another computer sent with: the one it
 * names, only when it's on here. Another account could have a vault of the
 * same name with another key in it, and nothing is ever read with one the
 * person didn't turn on.
 */
export function allowedAccount(asked?: string): string | undefined {
  return onePasswordAccounts().find(({ id }) => id === asked)?.id
}

/** Whether a reference is written the way 1Password's are. */
export function isOnePasswordReference(reference: string): boolean {
  return reference.length <= 1024 && REFERENCE.test(reference)
}

/** The same for a key with a word before it, as `Bearer op://…` in a header. */
export function isKeyReference(text: string): boolean {
  return isOnePasswordReference(text.replace(/^[A-Za-z][\w-]{0,31} /, ""))
}

/** Reads a reference and drops what it holds, or throws what is wrong. */
export async function checkReference(source: VaultRef): Promise<void> {
  await callDesktop("check_secret_reference", { source }, z.null())
}

/** The MCP servers that read a key with an account. */
export function serversReading(
  accountId: string,
  servers: McpServers | undefined
): string[] {
  return (servers?.servers ?? [])
    .filter(({ server }) => {
      const fields = server.type === "stdio" ? server.env : server.headers
      const client = server.type === "http" ? server.oauth?.reference : null
      return [...fields.map(({ reference }) => reference), client].some(
        (reference) => reference?.account === accountId
      )
    })
    .map(({ name }) => name)
}

/** An account's id as T3 Code names its secret providers, without dots. */
export function toProviderId(accountId: string): string {
  return accountId.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 64)
}
